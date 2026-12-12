const path = require('path');
const { execFileSync } = require('child_process');

const authPath = path.join(__dirname, '..', 'freeradius', 'perl', 'hotbando_auth.pl');
const perlDir = path.dirname(authPath);

function perlResult(body) {
    const harness = `
        use strict;
        no strict 'vars';
        use JSON::PP qw(encode_json);
        do $ARGV[0] or die $@ || $!;
        no warnings 'redefine';
        ${body}
    `;
    return JSON.parse(execFileSync('perl', ['-I', perlDir, '-MJSON::PP', '-e', harness, authPath], { encoding: 'utf8' }));
}

function postAuth(allowanceExpression) {
    return perlResult(`
        *main::_load_allowance = sub { return ${allowanceExpression}; };
        $RAD_REQUEST{'User-Name'} = '255700000001';
        my $status = main::post_auth();
        print encode_json({ status => $status, reply => \\%RAD_REPLY });
    `);
}

describe('FreeRADIUS post-auth entitlement revalidation', () => {
    test('database unavailable after authorize rejects instead of accepting without limits', () => {
        const result = perlResult(`
            *main::_db_connect = sub { return undef; };
            $RAD_REQUEST{'User-Name'} = '255700000001';
            my $authorize = main::authorize();
            my $post_auth = main::post_auth();
            print encode_json({ authorize => $authorize, post_auth => $post_auth });
        `);
        expect(result).toEqual({ authorize: 6, post_auth: 0 });
    });

    test('authorization query exceptions reject instead of escaping module handling', () => {
        const result = perlResult(`
            *main::_find_entitled_user = sub { die "authorize query failed"; };
            $RAD_REQUEST{'User-Name'} = '255700000001';
            my $status = main::authorize();
            print encode_json({ status => $status });
        `);
        expect(result).toEqual({ status: 0 });
    });

    test('allowance lookup exception rejects', () => {
        expect(postAuth('die "db query failed"')).toMatchObject({ status: 0, reply: {} });
    });

    test.each([
        ['no user row', 'undef'],
        ['zero balances', '[0, 0, 0, 0, 0]'],
        ['expired paid entitlement without free bytes', '[0, 800, 1000, 0, 0]']
    ])('rejects %s', (_label, allowance) => {
        expect(postAuth(allowance)).toMatchObject({ status: 0, reply: {} });
    });

    test('active capped paid entitlement returns time and remaining byte limits', () => {
        const result = postAuth('[0, 80, 1000, 1200, 1]');
        expect(result.status).toBe(2);
        expect(result.reply).toMatchObject({ 'Session-Timeout': 1200, 'Mikrotik-Total-Limit': 80 });
    });

    test('active unlimited paid entitlement remains valid without byte cap', () => {
        const result = postAuth('[0, 0, 0, 3600, 1]');
        expect(result.status).toBe(2);
        expect(result.reply).toEqual({ 'Session-Timeout': 3600 });
    });

    test('free/ad allowance works when paid entitlement is inactive', () => {
        const result = postAuth('[500, 800, 1000, 0, 0]');
        expect(result.status).toBe(2);
        expect(result.reply).toEqual({ 'Mikrotik-Total-Limit': 500 });
    });

    test('expired paid bytes are not returned as paid quota but active free bytes remain valid', () => {
        const result = postAuth('[250, 800, 1000, 0, 0]');
        expect(result.status).toBe(2);
        expect(result.reply).toEqual({ 'Mikrotik-Total-Limit': 250 });
    });

    test('distinguishes 12-digit phone numbers from MAC addresses', () => {
        const result = perlResult(`
            print encode_json({
                phone12 => main::_is_mac('255711111111'),
                phonePlus => main::_is_mac('+255711111111'),
                macColon => main::_is_mac('AA:BB:CC:DD:EE:FF'),
                macDash => main::_is_mac('aa-bb-cc-dd-ee-ff'),
                macDot => main::_is_mac('aabb.ccdd.eeff'),
                macBareHex => main::_is_mac('aabbccddeeff')
            });
        `);
        expect(result).toEqual({
            phone12: 0,
            phonePlus: 0,
            macColon: 1,
            macDash: 1,
            macDot: 1,
            macBareHex: 1
        });
    });

    test('resolves safe MySQL session timezone defaulting to +03:00', () => {
        const result = perlResult(`
            $ENV{DB_SESSION_TIMEZONE} = '';
            my $def = main::_resolve_db_timezone();
            $ENV{DB_SESSION_TIMEZONE} = 'Z';
            my $z = main::_resolve_db_timezone();
            $ENV{DB_SESSION_TIMEZONE} = 'invalid; DROP TABLE users';
            my $bad = main::_resolve_db_timezone();
            print encode_json({ def => $def, z => $z, bad => $bad });
        `);
        expect(result).toEqual({ def: '+03:00', z: 'UTC', bad: '+03:00' });
    });

    test('MAC post_auth requires and atomically consumes a portal MAC connect grant', () => {
        const accepted = perlResult(`
            *main::_load_allowance = sub { return [500, 0, 0, 0, 0]; };
            *main::_consume_portal_mac_grant = sub { return 1; };
            $RAD_REQUEST{'User-Name'} = 'AA:BB:CC:DD:EE:FF';
            my $status = main::post_auth();
            print encode_json({ status => $status, reply => \\%RAD_REPLY });
        `);
        expect(accepted).toEqual({ status: 2, reply: { 'Mikrotik-Total-Limit': 500 } });

        const rejected = perlResult(`
            *main::_load_allowance = sub { return [500, 0, 0, 0, 0]; };
            *main::_consume_portal_mac_grant = sub { return 0; };
            $RAD_REQUEST{'User-Name'} = 'AA:BB:CC:DD:EE:FF';
            my $status = main::post_auth();
            print encode_json({ status => $status });
        `);
        expect(rejected).toEqual({ status: 0 });
    });
});
