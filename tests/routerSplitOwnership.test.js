const { recordRouterSplit } = require('../services/routerSplit');

test('uses the order ownership snapshot instead of the router current assignment', async () => {
  const statements = [];
  const executor = {
    execute: jest.fn(async (sql, params = []) => {
      statements.push({ sql, params });
      if (sql.includes('SELECT id FROM router_sales')) return [[]];
      if (sql.includes('SELECT id, balance, repayment_percent')) return [[]];
      if (sql.includes('INSERT INTO router_sales')) return [{ affectedRows: 1 }];
      if (sql.includes('UPDATE resellers SET balance')) return [{ affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    })
  };

  await expect(recordRouterSplit(executor, null, {
    orderReference: 'HB-OWNERSHIP', purpose: 'package_purchase', routerId: 'router-1', amount: 100,
    currency: 'TZS', customerId: 7,
    ownershipSnapshot: {
      assignment_id: 12, reseller_user_id: 44, commission_percent: 35, partner_id: 8
    }
  })).resolves.toEqual(expect.objectContaining({ recorded: true, hq: 35, reseller: 65 }));

  expect(statements.some(({ sql }) => sql.includes('FROM router_assignments WHERE router_id'))).toBe(false);
  const sale = statements.find(({ sql }) => sql.includes('INSERT INTO router_sales'));
  expect(sale.params.slice(0, 6)).toEqual(['HB-OWNERSHIP', 'router-1', 12, 44, 7, 'package_purchase']);
});
