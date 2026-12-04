# HotBando FreeRADIUS Perl Authentication Module
# Supports two auth methods used by the MikroTik hotspot:
#
#   1. MAC auth (mac-auth-mode=mac-as-username-and-password):
#      User-Name / User-Password = client MAC address.
#      The MAC is matched against users.mac_address. If the user is
#      entitled while paid time/data remains OR free_bytes remain,
#      the request is accepted and the client gets internet.
#
#   2. Phone auth (login-by=http-pap,http-chap):
#      User-Name = phone_number, User-Password = plaintext password.
#      The bcrypt hash is verified via Perl's crypt() function
#      (supports $2a$/$2b$ on Ubuntu 22.04+).

use DBI;
use strict;
use vars qw(%RAD_REQUEST %RAD_CHECK %RAD_REPLY);
use lib '/etc/raddb/mods-config/perl';
use HotBandoAccounting qw(calculate_usage_delta split_allowance_delta);

my $db_host = $ENV{DB_HOST} || 'db';
my $db_port = $ENV{DB_PORT} || '3306';
my $db_name = $ENV{DB_NAME} || 'hotbando';
my $db_user = $ENV{DB_USER} || 'hotbando';
my $db_pass = $ENV{DB_PASSWORD} || 'hotbando_pass';

use constant {
    RLM_MODULE_REJECT  => 0,
    RLM_MODULE_FAIL    => 1,
    RLM_MODULE_OK      => 2,
    RLM_MODULE_HANDLED => 3,
    RLM_MODULE_INVALID => 4,
    RLM_MODULE_NOTFOUND => 6,
};

sub _db_connect {
    return DBI->connect(
        "DBI:mysql:database=$db_name;host=$db_host;port=$db_port",
        $db_user, $db_pass,
        { RaiseError => 0, PrintError => 0, mysql_connect_timeout => 3 }
    );
}

# Normalize a MAC to 12 lowercase hex chars (handles AA:BB:.., aa-bb-.., MikroTik aa.bb.cc format)
sub _normalize_mac {
    my ($raw) = @_;
    my $mac = lc($raw || '');
    $mac =~ s/[^0-9a-f]//g;
    return $mac;
}

sub _is_mac {
    my ($username) = @_;
    return (_normalize_mac($username) =~ /^[0-9a-f]{12}$/) ? 1 : 0;
}

# Return the stored hash (for phone auth) or 1 (for MAC auth) if the user is entitled
sub _find_entitled_user {
    my ($username) = @_;

    my $dbh = _db_connect();
    return undef unless $dbh;

    my ($sql, @args);
    if (_is_mac($username)) {
        my $mac = _normalize_mac($username);
        # Only allow users with active time/data (entitled). Expired users
        # are rejected by RADIUS so they can only access the portal (walled
        # garden) to buy more internet, not the general internet.
        $sql = "SELECT 1
                FROM users u
                WHERE REPLACE(REPLACE(LOWER(u.mac_address), ':', ''), '-', '') = ?
                  AND u.role = 'customer'
                  AND u.is_active = 1
                  AND ((u.usage_until > NOW() AND (u.paid_data_limit_bytes = 0 OR u.paid_bytes_remaining > 0)) OR u.free_bytes > 0)
                LIMIT 1";
        @args = ($mac);
    } else {
        # Phone auth: only allow if the user has active time/data or free bytes.
        # Otherwise they can only reach the captive portal to purchase more.
        $sql = "SELECT u.password
                FROM users u
                WHERE u.phone_number = ?
                  AND u.role = 'customer'
                  AND u.is_active = 1
                  AND ((u.usage_until > NOW() AND (u.paid_data_limit_bytes = 0 OR u.paid_bytes_remaining > 0)) OR u.free_bytes > 0)
                LIMIT 1";
        @args = ($username);
    }

    my $sth = $dbh->prepare($sql);
    $sth->execute(@args);
    my ($result) = $sth->fetchrow_array();
    $sth->finish();
    $dbh->disconnect();

    return $result;
}

# Load the remaining allowance for reply attributes. Without this the local
# RouterOS user limits are ignored once RADIUS authenticates the session.
sub _load_allowance {
    my ($username) = @_;

    my $dbh = _db_connect();
    return undef unless $dbh;

    my ($where, @args);
    if (_is_mac($username)) {
        $where = "REPLACE(REPLACE(LOWER(u.mac_address), ':', ''), '-', '') = ?";
        @args = (_normalize_mac($username));
    } else {
        $where = "u.phone_number = ?";
        @args = ($username);
    }

    my $sql = "SELECT u.free_bytes, u.paid_bytes_remaining, u.paid_data_limit_bytes,
                      GREATEST(TIMESTAMPDIFF(SECOND, NOW(), u.usage_until), 0) AS seconds_left,
                      (u.usage_until > NOW() AND (u.paid_data_limit_bytes = 0 OR u.paid_bytes_remaining > 0)) AS paid
               FROM users u
               WHERE $where
                 AND u.role = 'customer'
                 AND u.is_active = 1
               LIMIT 1";

    my $sth = $dbh->prepare($sql);
    $sth->execute(@args);
    my @row = $sth->fetchrow_array();
    $sth->finish();
    $dbh->disconnect();

    return @row ? \@row : undef;
}

sub authorize {
    my $username = $RAD_REQUEST{'User-Name'} || '';
    return RLM_MODULE_NOTFOUND unless $username;

    my $result;
    my $looked_up = eval {
        $result = _find_entitled_user($username);
        1;
    };
    unless ($looked_up) {
        my $error = $@ || 'authorization lookup failed';
        warn "HB-RADIUS-AUTH-AUTHORIZE-001: entitlement lookup failed; rejecting authorization: $error\n";
        return RLM_MODULE_REJECT;
    }
    return RLM_MODULE_NOTFOUND unless $result;

    if (_is_mac($username)) {
        # MAC auth: the router only needs to know the MAC is entitled.
        # No password verification required (password == MAC anyway).
        $RAD_CHECK{'Auth-Type'} = 'Accept';
    } else {
        $RAD_CHECK{'Auth-Type'} = 'PAP';
        $RAD_CHECK{'Crypt-Password'} = $result;
    }

    return RLM_MODULE_OK;
}

sub authenticate {
    my $password = $RAD_REQUEST{'User-Password'} || '';
    return RLM_MODULE_REJECT unless $password;

    my $username = $RAD_REQUEST{'User-Name'} || '';
    return RLM_MODULE_REJECT unless $username;

    # MAC auth requests are entitlement-only (Auth-Type Accept short-circuits,
    # but keep this as a safety net for Auth-Type PAP flows).
    return RLM_MODULE_OK if _is_mac($username);

    my $stored_hash;
    my $looked_up = eval {
        $stored_hash = _find_entitled_user($username);
        1;
    };
    unless ($looked_up) {
        warn "HB-RADIUS-AUTHENTICATE-001: entitlement lookup failed; rejecting authentication: " . ($@ || 'unknown error') . "\n";
        return RLM_MODULE_REJECT;
    }
    return RLM_MODULE_REJECT unless $stored_hash;

    my $result = crypt($password, $stored_hash);
    return ($result eq $stored_hash) ? RLM_MODULE_OK : RLM_MODULE_REJECT;
}

sub post_auth {
    my $username = $RAD_REQUEST{'User-Name'} || '';
    unless ($username) {
        warn "HB-RADIUS-AUTH-POSTAUTH-001: missing username; rejecting authorization\n";
        return RLM_MODULE_REJECT;
    }

    my $allowance;
    my $loaded = eval {
        $allowance = _load_allowance($username);
        1;
    };
    unless ($loaded && $allowance) {
        my $error = $@ || 'allowance row unavailable';
        warn "HB-RADIUS-AUTH-POSTAUTH-002: failed to revalidate allowance; rejecting authorization: $error\n";
        return RLM_MODULE_REJECT;
    }

    my ($free_bytes, $paid_bytes, $paid_limit, $seconds_left, $paid) = @$allowance;

    # Authorization and post-auth can be separated by time or a DB failure.
    # Recheck that a currently valid paid entitlement or free balance remains
    # before returning Access-Accept; a missing quota row is never unlimited.
    my $paid_valid = $paid && $seconds_left > 0 &&
        (!$paid_limit || $paid_limit <= 0 || $paid_bytes > 0);
    my $free_valid = !$paid_valid && $free_bytes > 0;
    unless ($paid_valid || $free_valid) {
        warn "HB-RADIUS-AUTH-POSTAUTH-003: no current allowance; rejecting authorization\n";
        return RLM_MODULE_REJECT;
    }

    if ($paid && $seconds_left > 0) {
        # Paid package: let the session live for the remaining package time.
        $RAD_REPLY{'Session-Timeout'} = int($seconds_left);
    }

    # If user has free bytes (from ads), set byte limit
    # (handled below in the bytes section)

    # A capped paid package gets a RouterOS byte limit. When paid entitlement
    # is not active, ad-earned data remains independently usable.
    my $bytes = ($paid && $paid_limit > 0) ? $paid_bytes : ((!$paid && $free_bytes > 0) ? $free_bytes : 0);
    if ($bytes > 0) {
        $bytes = int($bytes);
        $RAD_REPLY{'Mikrotik-Total-Limit'} = $bytes % 4294967296;
        if ($bytes >= 4294967296) {
            $RAD_REPLY{'Mikrotik-Total-Limit-Gigawords'} = int($bytes / 4294967296);
        }
    }

    return RLM_MODULE_OK;
}

sub _write_connection_log {
    my ($dbh, $status, $nas_ip, $nas_id, $nas_identity, $session_id, $generation, $username, $mac, $session_time, $input, $output) = @_;
    my ($where, @user_args);
    if (_is_mac($username)) {
        $where = "REPLACE(REPLACE(LOWER(mac_address), ':', ''), '-', '') = ?";
        @user_args = (_normalize_mac($username));
    } else {
        $where = 'phone_number = ?';
        @user_args = ($username);
    }
    my ($user_id) = $dbh->selectrow_array(
        "SELECT id FROM users WHERE $where AND role = 'customer' LIMIT 1",
        undef, @user_args
    );

    # user_connection_logs requires a real router FK. If the NAS is not
    # registered, preserve the usage ledger/balance update but skip this view.
    my ($router_id) = $nas_ip
        ? $dbh->selectrow_array('SELECT id FROM mikrotiks WHERE host = ? LIMIT 1', undef, $nas_ip)
        : ();
    ($router_id) = $dbh->selectrow_array('SELECT id FROM mikrotiks WHERE router_id = ? LIMIT 1', undef, $nas_id)
        if !$router_id && $nas_id;
    return unless $router_id;

    if ($status eq 'start') {
        $dbh->do(
            "INSERT IGNORE INTO user_connection_logs
                (user_id, mac_address, router_id, ip_address, nas_identity, acct_session_id, session_generation, action, session_duration, bytes_uploaded, bytes_downloaded)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'connect', ?, 0, 0)",
            undef, $user_id, $mac, $router_id, ($nas_ip || undef), $nas_identity, $session_id, $generation, $session_time
        );
    } elsif ($status eq 'interim-update') {
        $dbh->do(
            "UPDATE user_connection_logs
             SET session_duration = GREATEST(session_duration, ?),
                 bytes_downloaded = GREATEST(bytes_downloaded, ?),
                 bytes_uploaded = GREATEST(bytes_uploaded, ?)
             WHERE nas_identity = ? AND acct_session_id = ? AND session_generation = ? AND action = 'connect'",
            undef, $session_time, $input, $output, $nas_identity, $session_id, $generation
        );
    } elsif ($status eq 'stop') {
        $dbh->do(
            "INSERT IGNORE INTO user_connection_logs
                (user_id, mac_address, router_id, ip_address, nas_identity, acct_session_id, session_generation, action, session_duration, bytes_uploaded, bytes_downloaded)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'disconnect', ?, ?, ?)",
            undef, $user_id, $mac, $router_id, ($nas_ip || undef), $nas_identity, $session_id, $generation, $session_time, $output, $input
        );
    }
}

sub accounting {
    my $status = lc($RAD_REQUEST{'Acct-Status-Type'} || '');
    return RLM_MODULE_OK unless $status eq 'start' || $status eq 'interim-update' || $status eq 'stop';

    my $session_id = $RAD_REQUEST{'Acct-Session-Id'} || '';
    my $username = $RAD_REQUEST{'User-Name'} || '';
    return RLM_MODULE_OK unless $session_id && $username;

    # Prefer the source NAS IP, which distinguishes routers even when operators
    # accidentally reuse NAS-Identifier values. Fall back to the identifier only
    # when the NAS-IP-Address attribute is absent.
    my $nas_ip = $RAD_REQUEST{'NAS-IP-Address'} || '';
    my $nas_id = $RAD_REQUEST{'NAS-Identifier'} || '';
    my $nas = $nas_ip ? "ip:$nas_ip" : ($nas_id ? "id:$nas_id" : 'unknown-nas');
    my $mac = $RAD_REQUEST{'Calling-Station-Id'} || '';
    my $input = ($RAD_REQUEST{'Acct-Input-Gigawords'} || 0) * 4294967296 + ($RAD_REQUEST{'Acct-Input-Octets'} || 0);
    my $output = ($RAD_REQUEST{'Acct-Output-Gigawords'} || 0) * 4294967296 + ($RAD_REQUEST{'Acct-Output-Octets'} || 0);
    my $dbh = _db_connect();
    unless ($dbh) {
        warn "HB-RADIUS-ACCOUNTING-001: database connection failed; NAS should retry accounting";
        return RLM_MODULE_FAIL;
    }

    # SQL errors must escape DBI so the transaction is rolled back and the
    # accounting packet is not acknowledged as successfully persisted.
    $dbh->{RaiseError} = 1;
    $dbh->{PrintError} = 0;

    eval {
        $dbh->begin_work();
        $dbh->do(
            'INSERT IGNORE INTO radius_usage_sessions (nas_identity, acct_session_id, username, mac_address) VALUES (?, ?, ?, ?)',
            undef, $nas, $session_id, $username, $mac
        );
        if ($status eq 'start') {
            my $session = $dbh->selectrow_hashref(
                'SELECT UNIX_TIMESTAMP(ended_at) AS ended_at_epoch, session_generation FROM radius_usage_sessions WHERE nas_identity = ? AND acct_session_id = ? FOR UPDATE',
                undef, $nas, $session_id
            );
            if ($session->{ended_at_epoch}) {
                my $event_timestamp = $RAD_REQUEST{'Event-Timestamp'} || 0;
                die 'reused Acct-Session-Id requires a newer Event-Timestamp' unless
                    $event_timestamp && $event_timestamp > $session->{ended_at_epoch};
                $dbh->do(
                    'UPDATE radius_usage_sessions SET username = ?, mac_address = ?, session_generation = session_generation + 1, input_octets = 0, output_octets = 0, last_accounting_at = NOW(), ended_at = NULL WHERE nas_identity = ? AND acct_session_id = ?',
                    undef, $username, $mac, $nas, $session_id
                );
                $session->{session_generation}++;
            }
            _write_connection_log(
                $dbh, $status, $nas_ip, $nas_id, $nas, $session_id, $session->{session_generation}, $username, $mac,
                ($RAD_REQUEST{'Acct-Session-Time'} || 0), $input, $output
            );
            $dbh->commit();
            $dbh->disconnect();
            return RLM_MODULE_OK;
        }
        # Serialize cumulative-counter deltas for this NAS session. Otherwise
        # concurrent interim/stop packets can charge bytes from stale counters.
        my $session = $dbh->selectrow_hashref(
            'SELECT input_octets, output_octets, session_generation FROM radius_usage_sessions WHERE nas_identity = ? AND acct_session_id = ? FOR UPDATE',
            undef, $nas, $session_id
        );
        my $delta = calculate_usage_delta(
            $session->{input_octets}, $session->{output_octets}, $input, $output
        );
        # Update session and user together in one statement to minimize lock time
        $dbh->do(
            "UPDATE radius_usage_sessions SET username = ?, mac_address = ?, input_octets = GREATEST(input_octets, ?), output_octets = GREATEST(output_octets, ?), last_accounting_at = NOW(), ended_at = IF(? = 'stop', NOW(), ended_at) WHERE nas_identity = ? AND acct_session_id = ?",
            undef, $username, $mac, $input, $output, $status, $nas, $session_id
        );

        if ($delta > 0) {
            my ($where, @args);
            if (_is_mac($username)) {
                $where = "REPLACE(REPLACE(LOWER(mac_address), ':', ''), '-', '') = ?";
                @args = (_normalize_mac($username));
            } else {
                $where = 'phone_number = ?';
                @args = ($username);
            }
            # Sessions have distinct counter rows but share customer balances.
            # Lock the balance before calculating deductions.
            my $user = $dbh->selectrow_hashref(
                "SELECT id, paid_bytes_remaining, paid_data_limit_bytes, free_bytes,
                        (usage_until > NOW()) AS paid_active
                 FROM users WHERE $where AND role = 'customer' LIMIT 1 FOR UPDATE",
                undef, @args
            );
            if ($user) {
                my ($from_paid, $from_free) = split_allowance_delta($user, $delta);
                # Apply bounded arithmetic under the row lock; do not write
                # balances calculated from a stale snapshot.
                $dbh->do(
                    'UPDATE users SET paid_bytes_remaining = GREATEST(paid_bytes_remaining - ?, 0), free_bytes = GREATEST(free_bytes - ?, 0) WHERE id = ?',
                    undef, $from_paid, $from_free, $user->{id}
                );
            }
        }
        _write_connection_log(
            $dbh, $status, $nas_ip, $nas_id, $nas, $session_id, $session->{session_generation}, $username, $mac,
            ($RAD_REQUEST{'Acct-Session-Time'} || 0), $input, $output
        );
        $dbh->commit();
        1;
    } or do {
        my $error = $@ || 'RADIUS accounting failed';
        eval { $dbh->rollback(); };
        warn "HB-RADIUS-ACCOUNTING-001: usage update failed; NAS should retry accounting: $error";
        $dbh->disconnect();
        return RLM_MODULE_FAIL;
    };
    $dbh->disconnect();
    return RLM_MODULE_OK;
}

1;

