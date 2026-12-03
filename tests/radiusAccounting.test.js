const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const perlDir = path.join(__dirname, '..', 'freeradius', 'perl');
const authSource = fs.readFileSync(path.join(perlDir, 'hotbando_auth.pl'), 'utf8');
const dockerfile = fs.readFileSync(path.join(__dirname, '..', 'freeradius', 'Dockerfile'), 'utf8');

function perlJson(expression) {
  const output = execFileSync('perl', [
    '-I' + perlDir,
    '-MJSON::PP',
    '-MHotBandoAccounting=calculate_usage_delta,split_allowance_delta',
    '-e',
    'print encode_json(' + expression + ');',
  ], { encoding: 'utf8' });
  return JSON.parse(output);
}

describe('FreeRADIUS accounting invariants', () => {
  test('repeated and out-of-order cumulative counters do not charge twice', () => {
    expect(perlJson('calculate_usage_delta(100, 200, 100, 200)')).toBe(0);
    expect(perlJson('calculate_usage_delta(100, 200, 150, 250)')).toBe(100);
    expect(perlJson('calculate_usage_delta(100, 200, 50, 250)')).toBe(50);
  });

  test('active capped package consumes paid bytes before free bytes', () => {
    expect(perlJson('do { my ($p, $f) = split_allowance_delta({ paid_active => 1, paid_data_limit_bytes => 1000, paid_bytes_remaining => 80, free_bytes => 100 }, 100); [$p, $f] }'))
      .toEqual([80, 20]);
  });

  test('expired paid bytes are retained; only the authorized free allowance is consumed', () => {
    expect(perlJson('do { my ($p, $f) = split_allowance_delta({ paid_active => 0, paid_data_limit_bytes => 1000, paid_bytes_remaining => 800, free_bytes => 100 }, 60); [$p, $f] }'))
      .toEqual([0, 60]);
  });

  test('active uncapped paid entitlement does not debit byte buckets', () => {
    expect(perlJson('do { my ($p, $f) = split_allowance_delta({ paid_active => 1, paid_data_limit_bytes => 0, paid_bytes_remaining => 0, free_bytes => 100 }, 60); [$p, $f] }'))
      .toEqual([0, 0]);
  });

  test('accounting serializes session and customer rows and reports persistence failures', () => {
    expect(authSource).toMatch(/SELECT input_octets, output_octets FROM radius_usage_sessions[\s\S]*?FOR UPDATE/);
    expect(authSource).toMatch(/FROM users WHERE \$where AND role = 'customer' LIMIT 1 FOR UPDATE/);
    expect(authSource).toMatch(/RLM_MODULE_FAIL\s*=>\s*1/);
    expect(authSource).toMatch(/return RLM_MODULE_FAIL;/);
    expect(authSource).toMatch(/HB-RADIUS-ACCOUNTING-001/);
    expect(dockerfile).toMatch(/COPY perl\/HotBandoAccounting\.pm \/etc\/raddb\/mods-config\/perl\/HotBandoAccounting\.pm/);
  });
});
