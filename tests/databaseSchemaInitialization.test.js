const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

describe('MySQL schema initialization contract', () => {
    test.each(['docker-compose.yml', 'docker-compose.prod.yml'])('%s initializes schema, business migration, HQ schema, then RADIUS views', file => {
        const compose = fs.readFileSync(path.join(root, file), 'utf8');
        const schemaAt = compose.indexOf('./database/schema.sql:/docker-entrypoint-initdb.d/01-schema.sql');
        const businessAt = compose.indexOf('./database/migrations/001-business-fixes.sql:/docker-entrypoint-initdb.d/02-business-fixes.sql:ro');
        const hqAt = compose.indexOf('./database/migrate-hq-management.sql:/docker-entrypoint-initdb.d/03-hq-management.sql:ro');
        const radiusAt = compose.indexOf('./freeradius/sql-views.sql:/docker-entrypoint-initdb.d/04-radius-views.sql:ro');
        expect(schemaAt).toBeGreaterThan(-1);
        expect(businessAt).toBeGreaterThan(schemaAt);
        expect(hqAt).toBeGreaterThan(businessAt);
        expect(radiusAt).toBeGreaterThan(hqAt);
    });

    test('fresh and upgrade schema include ads expiry and payout fields while retaining paid status', () => {
        const schema = fs.readFileSync(path.join(root, 'database/schema.sql'), 'utf8');
        const business = fs.readFileSync(path.join(root, 'database/migrations/001-business-fixes.sql'), 'utf8');
        const withdrawal = fs.readFileSync(path.join(root, 'database/migrate-withdrawal-payouts.js'), 'utf8');
        const ads = schema.match(/CREATE TABLE IF NOT EXISTS `ads` \(([\s\S]*?)\n\) ENGINE=/)?.[1] || '';
        const withdrawals = schema.match(/CREATE TABLE IF NOT EXISTS `reseller_withdrawals` \(([\s\S]*?)\n\) ENGINE=/)?.[1] || '';
        for (const column of ['duration_options', 'price_shilling', 'category_id', 'expires_at', 'deleted_at', 'deleted_by', 'delete_reason']) {
            expect(ads).toContain(`\`${column}\``);
            expect(business).toContain(`'${column}'`);
        }
        for (const column of ['fee', 'payout_amount', 'order_reference', 'provider_ref', 'attempts', 'last_error', 'requested_at', 'sent_at']) {
            expect(withdrawals).toContain(`\`${column}\``);
            expect(business).toContain(`'${column}'`);
            expect(withdrawal).toContain(`${column}:`);
        }
        expect(withdrawals).toContain("'paid'");
        expect(business).toContain("''paid''");
        expect(withdrawal).toContain("'paid'");
    });

    test('alternate payments-ledger migration validates the app schema instead of silently no-oping', () => {
        const migration = fs.readFileSync(path.join(root, 'database/migrations/20251028_add_payments_ledger.sql'), 'utf8');
        expect(migration).toContain('hb_validate_canonical_payments');
        expect(migration).toContain("'user_id', 'package_id', 'amount', 'payment_method', 'status', 'activated'");
        expect(migration).not.toContain('business_id');
        expect(migration).not.toMatch(/CREATE TABLE IF NOT EXISTS payments/i);
    });

    test('base schema and migration create the branch columns and table used by router/location queries', () => {
        const schema = fs.readFileSync(path.join(root, 'database/schema.sql'), 'utf8');
        const migration = fs.readFileSync(path.join(root, 'database/migrate-hq-management.sql'), 'utf8');
        expect(schema).toMatch(/CREATE TABLE IF NOT EXISTS `locations`[\s\S]*?`branch_id` INT/);
        expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS `branches`/);
        expect(migration).toMatch(/CREATE PROCEDURE IF NOT EXISTS `sp_add_branch_id_to_locations`/);
        expect(migration).not.toMatch(/\b(?:DROP TABLE|TRUNCATE TABLE|DELETE FROM)\b/i);
        expect(migration).toMatch(/CREATE TABLE IF NOT EXISTS `branches`/);
    });

    test('WireGuard uniqueness migration accepts MySQL 8 generated-expression metadata formatting', () => {
        const schema = fs.readFileSync(path.join(root, 'database/schema.sql'), 'utf8');
        const migration = fs.readFileSync(
            path.join(root, 'database/migrations/20261211_add_wireguard_ip_uniqueness.sql'),
            'utf8'
        );

        expect(schema).toMatch(/wireguard_ip_unique` VARCHAR\(50\) GENERATED ALWAYS AS \(NULLIF\(TRIM\(`wireguard_ip`\), ''\)\) STORED/);
        expect(migration).toContain("REPLACE(REPLACE(v_expression, '_utf8mb4', ''), CHAR(92), '')");
        expect(migration).toContain("v_expression <> v_expected_expression");
        expect(migration).toMatch(/Duplicate non-empty WireGuard IPs exist/);
        expect(migration).toMatch(/Existing WireGuard IP index conflicts/);
    });

    test('FreeRADIUS migration and Compose initialization use the same five-view source', () => {
        const migration = fs.readFileSync(path.join(root, 'database/migrate-radius.js'), 'utf8');
        const viewSource = fs.readFileSync(path.join(root, 'freeradius/sql-views.sql'), 'utf8');
        expect(migration).toContain("path.join(__dirname, '..', 'freeradius', 'sql-views.sql')");
        expect(migration).not.toMatch(/DROP VIEW IF EXISTS/);
        for (const name of [
            'radius_radcheck', 'radius_radreply', 'radius_radacct',
            'radius_radcheck_simple', 'radius_active_sessions'
        ]) {
            expect(viewSource).toMatch(new RegExp(`CREATE OR REPLACE VIEW ${name}\\b`));
        }
        expect(viewSource).toContain("'Crypt-Password'");
        expect(fs.realpathSync(path.join(root, 'database/radius-freeradius-config.sql')))
            .toBe(path.join(root, 'freeradius/sql-views.sql'));
    });

    test('fresh schema includes reseller/router migration tables and reseller columns', () => {
        const schema = fs.readFileSync(path.join(root, 'database/schema.sql'), 'utf8');
        const resellers = schema.match(/CREATE TABLE IF NOT EXISTS `resellers` \(([\s\S]*?)\n\) ENGINE=/)?.[1] || '';
        expect(resellers).toContain('`router_id`');
        expect(resellers).toContain('`location_id`');
        for (const table of [
            'router_assignments', 'equipment_partners', 'equipment_plans',
            'reseller_applications', 'reseller_financings', 'financing_repayments',
            'partner_payouts', 'router_sales'
        ]) {
            expect(schema).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS \`${table}\``));
        }
    });
});
