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
use Time::Local qw(timegm);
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

sub _resolve_db_timezone {
    my $raw = defined($ENV{DB_SESSION_TIMEZONE}) ? $ENV{DB_SESSION_TIMEZONE} : '+03:00';
    $raw =~ s/^\s+|\s+$//g;
    if ($raw =~ /^(?:Z|UTC|[+-](?:0\d|1[0-4]):[0-5]\d)$/i) {
        return uc($raw) eq 'Z' ? 'UTC' : $raw;
    }
    return '+03:00';
}

sub _db_connect {
    my $dbh = DBI->connect(
        "DBI:mysql:database=$db_name;host=$db_host;port=$db_port",
        $db_user, $db_pass,
        { RaiseError => 0, PrintError => 0, mysql_connect_timeout => 3 }
    );
    if ($dbh) {
        my $tz = _resolve_db_timezone();
        $dbh->do('SET time_zone = ?', undef, $tz);
    }
    return $dbh;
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
    my $raw = $username || '';
    $raw =~ s/^\s+|\s+$//g;
    return 0 unless $raw;
    # Twelve-digit phone numbers (e.g. 2557XXXXXXXX or +2557XXXXXXXX) are pure
    # decimals and must use phone + password auth rather than MAC bypass.
    return 0 if $raw =~ /^\+?[0-9]+$/;
    return 1 if $raw =~ /^(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$/;
    return 1 if $raw =~ /^(?:[0-9a-fA-F]{4}\.){2}[0-9a-fA-F]{4}$/;
    return (_normalize_mac($raw) =~ /^[0-9a-f]{12}$/ && $raw =~ /[a-fA-F]/) ? 1 : 0;
}

# Return the stored hash (for phone auth) or 1 (for MAC auth) if the user is entitled.
# MAC auth additionally requires an active single-use portal connection grant
# (portal_connect_until >= NOW()) so Wi-Fi association always redirects through the
# captive portal and customer dashboard before accessing the internet.
sub _find_entitled_user {
    my ($username, $nas_router_id) = @_;

    my $dbh = _db_connect();
    return undef unless $dbh;

    my ($sql, @args);
    if (_is_mac($username)) {
        my $mac = _normalize_mac($username);
        my $rid = defined($nas_router_id) ? "$nas_router_id" : '';
        $rid =~ s/^\s+|\s+$//g;
        # Only allow MAC auth when the customer explicitly connected from the
        # HotBando captive portal/dashboard AND has active time/data remaining.
        $sql = "SELECT 1
                FROM users u
                WHERE REPLACE(REPLACE(LOWER(u.mac_address), ':', ''), '-', '') = ?
                  AND u.role = 'customer'
                  AND u.is_active = 1
                  AND u.portal_connect_until IS NOT NULL
                  AND u.portal_connect_until >= NOW()
                  AND (? = '' OR u.portal_connect_router_id IS NULL OR u.portal_connect_router_id = ?)
                  AND ((u.usage_until > NOW() AND (u.paid_data_limit_bytes = 0 OR u.paid_bytes_remaining > 0)) OR u.free_bytes > 0)
                LIMIT 1";
        @args = ($mac, $rid, $rid);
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
    return undef unless $sth && $sth->execute(@args);
    my ($result) = $sth->fetchrow_array();
    $sth->finish();
    $dbh->disconnect();

    return $result;
}

sub _consume_portal_mac_grant {
    my ($username, $nas_router_id) = @_;
    my $dbh = _db_connect();
    return 0 unless $dbh;

    my $mac = _normalize_mac($username);
    my $rid = defined($nas_router_id) ? "$nas_router_id" : '';
    $rid =~ s/^\s+|\s+$//g;

    my $affected = $dbh->do(
        "UPDATE users
         SET portal_connect_until = NULL,
             portal_connect_router_id = NULL
         WHERE REPLACE(REPLACE(LOWER(mac_address), ':', ''), '-', '') = ?
           AND role = 'customer'
           AND is_active = 1
           AND portal_connect_until IS NOT NULL
           AND portal_connect_until >= NOW()
           AND (? = '' OR portal_connect_router_id IS NULL OR portal_connect_router_id = ?)
         LIMIT 1",
        undef, $mac, $rid, $rid
    );
    $dbh->disconnect();
    return (defined($affected) && $affected !~ /^0E/i && int($affected) >= 1) ? 1 : 0;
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

sub _verify_nas_registered {
    my ($dbh, $nas_ip, $nas_id, $for_update) = @_;
    my $lock = $for_update ? ' FOR UPDATE' : '';
    my $routers = $nas_ip
        ? $dbh->selectall_arrayref("SELECT id, router_id FROM mikrotiks WHERE (host = ? OR wireguard_ip = ?) AND is_active = 1$lock", { Slice => {} }, $nas_ip, $nas_ip)
        : [];
    my $by_id = $nas_id
        ? $dbh->selectall_arrayref("SELECT id, router_id FROM mikrotiks WHERE router_id = ? AND is_active = 1$lock", { Slice => {} }, $nas_id)
        : [];
    die 'NAS identity is not registered to a router' unless @$routers || @$by_id;
    die 'NAS IP resolves to multiple routers' if @$routers > 1;
    die 'NAS-Identifier resolves to multiple routers' if @$by_id > 1;
    die 'NAS-IP and NAS-Identifier identify different routers'
        if @$routers && @$by_id && $routers->[0]{id} != $by_id->[0]{id};
    return @$routers ? $routers->[0] : $by_id->[0];
}

sub authorize {
    my $username = $RAD_REQUEST{'User-Name'} || '';
    return RLM_MODULE_NOTFOUND unless $username;

    my $nas_ip = $RAD_REQUEST{'NAS-IP-Address'} || '';
    my $nas_id = $RAD_REQUEST{'NAS-Identifier'} || '';
    $nas_ip =~ s/^\s+|\s+$//g;
    $nas_id =~ s/^\s+|\s+$//g;
    my $verified_router_id = '';
    if ($nas_ip =~ /\S/ || $nas_id =~ /\S/) {
        my $nas_ok = eval {
            my $dbh = _db_connect();
            die 'database connection unavailable' unless $dbh;
            $dbh->{RaiseError} = 1;
            $dbh->{PrintError} = 0;
            my $router = eval { _verify_nas_registered($dbh, $nas_ip, $nas_id, 0); } or do {
                my $err = $@;
                $dbh->disconnect();
                die $err;
            };
            $verified_router_id = $router->{router_id} || '';
            $dbh->disconnect();
            1;
        };
        unless ($nas_ok) {
            warn "HB-RADIUS-AUTH-AUTHORIZE-002: unknown or ambiguous NAS rejected: " . ($@ || 'unregistered NAS') . "\n";
            return RLM_MODULE_REJECT;
        }
    }

    my $result;
    my $looked_up = eval {
        $result = _find_entitled_user($username, $verified_router_id);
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

    if (_is_mac($username)) {
        my $nas_ip = $RAD_REQUEST{'NAS-IP-Address'} || '';
        my $nas_id = $RAD_REQUEST{'NAS-Identifier'} || '';
        $nas_ip =~ s/^\s+|\s+$//g;
        $nas_id =~ s/^\s+|\s+$//g;
        my $nas_router_id = '';
        if ($nas_ip =~ /\S/ || $nas_id =~ /\S/) {
            eval {
                my $dbh = _db_connect();
                die 'database connection unavailable' unless $dbh;
                $dbh->{RaiseError} = 1;
                $dbh->{PrintError} = 0;
                my $router = eval { _verify_nas_registered($dbh, $nas_ip, $nas_id, 0); } or do {
                    my $err = $@;
                    $dbh->disconnect();
                    die $err;
                };
                $nas_router_id = $router->{router_id} || '';
                $dbh->disconnect();
            };
            if ($@) {
                warn "HB-RADIUS-AUTH-POSTAUTH-004: NAS verification failed during post_auth: $@\n";
                return RLM_MODULE_REJECT;
            }
        }
        my $consumed = eval { _consume_portal_mac_grant($username, $nas_router_id); };
        if ($@ || !$consumed) {
            warn "HB-RADIUS-AUTH-POSTAUTH-005: missing or already consumed portal MAC grant; rejecting MAC auth\n";
            return RLM_MODULE_REJECT;
        }
    }

    return RLM_MODULE_OK;
}

sub _resolve_accounting_user {
    my ($dbh, $username) = @_;
    # Twelve-digit phone numbers (for example Tanzania's 255xxxxxxxxx) are
    # indistinguishable from separator-free hexadecimal MACs by shape alone.
    # Resolve both identities together; if they point at different customers,
    # the exactly-one-row check below fails closed instead of charging either.
    my $normalized_mac = _normalize_mac($username);
    my $users = $dbh->selectall_arrayref(
        "SELECT id, mac_address FROM users
         WHERE role = 'customer' AND is_active = 1
           AND (phone_number = ? OR REPLACE(REPLACE(REPLACE(LOWER(mac_address), ':', ''), '-', ''), '.', '') = ?)
         FOR UPDATE",
        { Slice => {} }, $username, $normalized_mac
    );
    die 'accounting username does not identify exactly one active customer' unless @$users == 1;
    return $users->[0];
}

sub _write_connection_log {
    my ($dbh, $status, $nas_ip, $nas_id, $nas_identity, $session_id, $generation, $user_id, $mac, $session_time, $input, $output) = @_;

    # A connection log has a router FK. Resolve the NAS to exactly one known
    # active router (host or wireguard_ip or router_id) and fail closed otherwise.
    my $router = _verify_nas_registered($dbh, $nas_ip, $nas_id, 1);
    my $router_id = $router->{id};

    if ($status eq 'start') {
        $dbh->do(
            "INSERT IGNORE INTO user_connection_logs
                (user_id, mac_address, router_id, ip_address, nas_identity, acct_session_id, session_generation, action, session_duration, bytes_uploaded, bytes_downloaded)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'connect', ?, 0, 0)",
            undef, $user_id, ($mac || ''), $router_id, ($nas_ip || undef), $nas_identity, $session_id, $generation, $session_time
        );
    } elsif ($status eq 'interim-update') {
        my ($connect_log_id) = $dbh->selectrow_array(
            "SELECT id FROM user_connection_logs WHERE nas_identity = ? AND acct_session_id = ? AND session_generation = ? AND action = 'connect' LIMIT 2",
            undef, $nas_identity, $session_id, $generation
        );
        die 'connect log row is missing for interim accounting packet' unless $connect_log_id;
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
            undef, $user_id, ($mac || ''), $router_id, ($nas_ip || undef), $nas_identity, $session_id, $generation, $session_time, $output, $input
        );
    }
}

sub _parse_event_timestamp {
    my ($raw) = @_;
    return undef unless defined $raw;
    my $val = "$raw";
    $val =~ s/^\s+|\s+$//g;
    return undef unless $val ne '';
    return ($val > 0 ? int($val) : undef) if $val =~ /^\d+$/;

    my %months = (
        jan => 0, feb => 1, mar => 2, apr => 3, may => 4, jun => 5,
        jul => 6, aug => 7, sep => 8, oct => 9, nov => 10, dec => 11,
    );
    if ($val =~ /^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})(?:\s+(?:UTC|GMT))?$/i) {
        my ($mon_name, $mday, $year, $hour, $min, $sec) = (lc($1), int($2), int($3), int($4), int($5), int($6));
        my $mon = $months{$mon_name};
        return undef unless defined $mon;
        my $epoch = eval { timegm($sec, $min, $hour, $mday, $mon, $year) };
        return (!$@ && defined($epoch) && $epoch > 0) ? int($epoch) : undef;
    }
    return undef;
}

sub accounting {
    my $status = lc($RAD_REQUEST{'Acct-Status-Type'} || '');
    return RLM_MODULE_OK unless $status eq 'start' || $status eq 'interim-update' || $status eq 'stop';

    my $session_id = $RAD_REQUEST{'Acct-Session-Id'} || '';
    my $username = $RAD_REQUEST{'User-Name'} || '';
    my $event_timestamp = _parse_event_timestamp($RAD_REQUEST{'Event-Timestamp'});
    unless ($session_id =~ /\S/ && $session_id !~ /[\x00-\x1f\x7f]/ && length($session_id) <= 128 &&
            $username =~ /\S/ && length($username) <= 128 &&
            defined($event_timestamp) && $event_timestamp > 0) {
        warn "HB-RADIUS-ACCOUNTING-002: missing/invalid session id, username, or Event-Timestamp; NAS should retry accounting\n";
        return RLM_MODULE_FAIL;
    }

    # Prefer the source NAS IP, which distinguishes routers even when operators
    # accidentally reuse NAS-Identifier values. Fall back to the identifier only
    # when the NAS-IP-Address attribute is absent.
    my $nas_ip = $RAD_REQUEST{'NAS-IP-Address'} || '';
    my $nas_id = $RAD_REQUEST{'NAS-Identifier'} || '';
    unless ($nas_ip =~ /\S/ || $nas_id =~ /\S/) {
        warn "HB-RADIUS-ACCOUNTING-003: missing NAS identity; NAS should retry accounting\n";
        return RLM_MODULE_FAIL;
    }
    $nas_ip =~ s/^\s+|\s+$//g;
    $nas_id =~ s/^\s+|\s+$//g;
    my $nas = $nas_ip =~ /\S/ ? "ip:$nas_ip" : "id:$nas_id";
    unless (length($nas) <= 256) {
        warn "HB-RADIUS-ACCOUNTING-003: NAS identity exceeds schema length; NAS should retry accounting\n";
        return RLM_MODULE_FAIL;
    }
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
        my $user = _resolve_accounting_user($dbh, $username);
        if ($status eq 'start') {
            $dbh->do(
                'INSERT IGNORE INTO radius_usage_sessions (nas_identity, acct_session_id) VALUES (?, ?)',
                undef, $nas, $session_id
            );
        }
        my $session = $dbh->selectrow_hashref(
            'SELECT input_octets, output_octets, username, user_id, session_generation, ended_at, started_event_timestamp, last_event_timestamp, last_event_status, last_event_input_octets, last_event_output_octets FROM radius_usage_sessions WHERE nas_identity = ? AND acct_session_id = ? FOR UPDATE',
            undef, $nas, $session_id
        );
        die 'accounting session has no persisted Start record' unless $session;

        if ($status eq 'start') {
            if (defined $session->{started_event_timestamp}) {
                if ($event_timestamp < $session->{last_event_timestamp}) {
                    # A provably older Start cannot reset counters or transfer
                    # session ownership.
                    $dbh->commit();
                    $dbh->disconnect();
                    return RLM_MODULE_OK;
                }
                if ($event_timestamp == $session->{last_event_timestamp}) {
                    if ($session->{last_event_status} eq 'start' &&
                        $input == $session->{last_event_input_octets} &&
                        $output == $session->{last_event_output_octets}) {
                        $dbh->commit();
                        $dbh->disconnect();
                        return RLM_MODULE_OK;
                    }
                    die 'conflicting Start packets share an Event-Timestamp';
                }
                die 'new Start is ambiguous while the prior session generation is still active'
                    unless $session->{ended_at};
                $session->{session_generation}++;
            }
            $dbh->do(
                'UPDATE radius_usage_sessions SET username = ?, user_id = ?, mac_address = ?, session_generation = ?, input_octets = ?, output_octets = ?, last_accounting_at = NOW(), ended_at = NULL, started_event_timestamp = ?, last_event_timestamp = ?, last_event_status = ?, last_event_input_octets = ?, last_event_output_octets = ? WHERE nas_identity = ? AND acct_session_id = ?',
                undef, $username, $user->{id}, $mac, $session->{session_generation}, $input, $output,
                $event_timestamp, $event_timestamp, $status, $input, $output, $nas, $session_id
            );
            _write_connection_log(
                $dbh, $status, $nas_ip, $nas_id, $nas, $session_id, $session->{session_generation}, $user->{id}, $mac,
                ($RAD_REQUEST{'Acct-Session-Time'} || 0), $input, $output
            );
            $dbh->commit();
            $dbh->disconnect();
            return RLM_MODULE_OK;
        }
        die 'session generation has no trusted Start timestamp; NAS Start must be retried'
            unless defined $session->{started_event_timestamp};
        if ($event_timestamp < $session->{started_event_timestamp}) {
            # This is provably earlier than the current generation. It is a
            # stale packet: acknowledge it as a no-op so the NAS stops retrying.
            $dbh->commit();
            $dbh->disconnect();
            return RLM_MODULE_OK;
        }
        if ($event_timestamp < $session->{last_event_timestamp}) {
            # Out-of-order cumulative counters never replace newer state.
            $dbh->commit();
            $dbh->disconnect();
            return RLM_MODULE_OK;
        }
        die 'accounting event belongs to another customer' unless defined($session->{user_id}) && $session->{user_id} == $user->{id};
        if ($event_timestamp == $session->{last_event_timestamp}) {
            if ($status eq $session->{last_event_status} &&
                $input == $session->{last_event_input_octets} &&
                $output == $session->{last_event_output_octets}) {
                $dbh->commit();
                $dbh->disconnect();
                return RLM_MODULE_OK;
            }
            die 'conflicting accounting packets share an Event-Timestamp';
        }
        die 'accounting packet arrived after session Stop' if $session->{ended_at};

        # Session row lock serializes cumulative counter deltas and generation.
        my $delta = calculate_usage_delta(
            $session->{input_octets}, $session->{output_octets}, $input, $output
        );
        $dbh->do(
            "UPDATE radius_usage_sessions SET input_octets = GREATEST(input_octets, CAST(? AS UNSIGNED)), output_octets = GREATEST(output_octets, CAST(? AS UNSIGNED)), last_accounting_at = NOW(), ended_at = IF(? = 'stop', NOW(), ended_at), last_event_timestamp = ?, last_event_status = ?, last_event_input_octets = ?, last_event_output_octets = ? WHERE nas_identity = ? AND acct_session_id = ?",
            undef, $input, $output, $status, $event_timestamp, $status, $input, $output, $nas, $session_id
        );

        if ($delta > 0) {
            # Sessions have distinct counter rows but share customer balances.
            # Lock the balance before calculating deductions.
            my $user = $dbh->selectrow_hashref(
                "SELECT id, paid_bytes_remaining, paid_data_limit_bytes, free_bytes,
                        (usage_until > NOW()) AS paid_active
                 FROM users WHERE id = ? AND role = 'customer' AND is_active = 1 FOR UPDATE",
                undef, $user->{id}
            );
            die 'accounting customer became inactive or disappeared' unless $user;
            my ($from_paid, $from_free) = split_allowance_delta($user, $delta);
            $dbh->do(
                'UPDATE users SET paid_bytes_remaining = GREATEST(paid_bytes_remaining - ?, 0), free_bytes = GREATEST(free_bytes - ?, 0) WHERE id = ?',
                undef, $from_paid, $from_free, $user->{id}
            );
        }
        _write_connection_log(
            $dbh, $status, $nas_ip, $nas_id, $nas, $session_id, $session->{session_generation}, $user->{id}, $mac,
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

