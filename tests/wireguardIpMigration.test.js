const fs = require('fs');
const path = require('path');

const migration = fs.readFileSync(path.join(__dirname, '../database/migrations/20261211_add_wireguard_ip_uniqueness.sql'), 'utf8');
const schema = fs.readFileSync(path.join(__dirname, '../database/schema.sql'), 'utf8');

describe('MySQL WireGuard IP uniqueness migration contract', () => {
    test('checks for duplicate non-empty normalized assignments before adding the unique index', () => {
        const duplicateGuard = migration.indexOf('GROUP BY allocated_ip HAVING COUNT(*) > 1');
        const addIndex = migration.indexOf('ADD UNIQUE KEY `uq_mikrotiks_wireguard_ip`');
        expect(duplicateGuard).toBeGreaterThan(-1);
        expect(duplicateGuard).toBeLessThan(addIndex);
        expect(migration).toContain("NULLIF(TRIM(`wireguard_ip`), '') IS NOT NULL");
        expect(migration).toContain('Duplicate non-empty WireGuard IPs exist');
    });

    test('preserves blank legacy values as NULL and prevents multiple real assignments', () => {
        expect(migration).toContain('GENERATED ALWAYS AS (NULLIF(TRIM(`wireguard_ip`), \'\')) STORED');
        expect(migration).toContain('UNIQUE KEY `uq_mikrotiks_wireguard_ip` (`wireguard_ip_unique`)');
        expect(schema).toContain('`wireguard_ip_unique` VARCHAR(50) GENERATED ALWAYS AS');
        expect(schema).toContain('UNIQUE KEY `uq_mikrotiks_wireguard_ip` (`wireguard_ip_unique`)');
    });

    test('contains no router data rewrite and documents a guarded manual rollback', () => {
        expect(migration).not.toMatch(/\bUPDATE\s+`?mikrotiks\b/i);
        expect(migration).not.toMatch(/\bDELETE\s+FROM\s+`?mikrotiks\b/i);
        expect(migration).toContain('Existing WireGuard IP index conflicts');
        expect(migration).toContain('-- ALTER TABLE `mikrotiks` DROP INDEX');
    });
});
