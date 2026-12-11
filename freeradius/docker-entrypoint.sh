#!/bin/sh
# HotBando FreeRADIUS entrypoint
# Substitutes environment variables in config files safely before starting.
set -eu

WG_NETWORK=${WG_NETWORK:-10.60.0.0/24}
if ! printf '%s\n' "$WG_NETWORK" | awk -F'[./]' 'NF != 5 { exit 1 } { for (i=1; i<=4; i++) if ($i !~ /^[0-9]+$/ || $i > 255) exit 1; if ($5 !~ /^[0-9]+$/ || $5 < 8 || $5 > 30) exit 1 }'; then
    echo "ERROR: WG_NETWORK must be a valid IPv4 CIDR between /8 and /30" >&2
    exit 1
fi

: "${RADIUS_SECRET:?RADIUS_SECRET must be set}"
: "${DB_PASSWORD:?DB_PASSWORD must be set}"
export DB_HOST="${DB_HOST:-db}"
export DB_PORT="${DB_PORT:-3306}"
export DB_NAME="${DB_NAME:-hotbando}"
export DB_USER="${DB_USER:-hotbando}"
export RADIUS_SECRET DB_PASSWORD

if ! printf '%s\n' "$DB_PORT" | grep -Eq '^[0-9]+$'; then
    echo "ERROR: DB_PORT must be numeric" >&2
    exit 1
fi

# Substitute WG_NETWORK in client files (validated IPv4 CIDR only)
for f in /etc/raddb/clients.conf /etc/raddb/mikrotik.secret; do
    if [ -f "$f" ]; then
        sed -i "s|@@WG_NETWORK@@|${WG_NETWORK:-10.60.0.0/24}|g" "$f"
    fi
done

# Safely substitute secrets and DB connection parameters via Perl %ENV so special
# characters (/, &, \, $, quotes, @) never break substitution or leak to process args.
perl - /etc/raddb/clients.conf /etc/raddb/mikrotik.secret /etc/raddb/mods-available/sql /etc/raddb/mods-enabled/sql <<'PERL'
use strict;
use warnings;
sub esc {
    my ($v) = @_;
    $v //= '';
    $v =~ s/\\/\\\\/g;
    $v =~ s/"/\\"/g;
    return $v;
}
my %map = (
    '${RADIUS_SECRET}' => esc($ENV{RADIUS_SECRET}),
    '${DB_HOST}'       => esc($ENV{DB_HOST}),
    '${DB_PORT}'       => $ENV{DB_PORT},
    '${DB_NAME}'       => esc($ENV{DB_NAME}),
    '${DB_USER}'       => esc($ENV{DB_USER}),
    '${DB_PASSWORD}'   => esc($ENV{DB_PASSWORD}),
    '@@DB_HOST@@'      => esc($ENV{DB_HOST}),
    '@@DB_PORT@@'      => $ENV{DB_PORT},
    '@@DB_NAME@@'      => esc($ENV{DB_NAME}),
    '@@DB_USER@@'      => esc($ENV{DB_USER}),
    '@@DB_PASSWORD@@'  => esc($ENV{DB_PASSWORD}),
    'hotbando_pass'    => esc($ENV{DB_PASSWORD}),
);
for my $path (@ARGV) {
    next unless -f $path;
    open my $in, '<', $path or die "open $path: $!";
    local $/;
    my $body = <$in>;
    close $in;
    for my $token (keys %map) {
        my $val = $map{$token};
        $body =~ s/\Q$token\E/$val/g;
    }
    open my $out, '>', $path or die "write $path: $!";
    print {$out} $body;
    close $out;
}
PERL

exec freeradius -f "$@"
