'use strict';

async function createApplicationAccount(executor, app) {
  if (!app?.id || !app.phone || !app.role || !app.password_hash) {
    throw new Error('Application is missing required account fields');
  }
  const [existing] = await executor.execute(
    'SELECT id FROM users WHERE phone_number = ? FOR UPDATE',
    [app.phone]
  );
  let userId;
  if (existing.length) {
    userId = existing[0].id;
    const [updated] = await executor.execute(
      'UPDATE users SET role = ?, is_active = 1 WHERE id = ?',
      [app.role, userId]
    );
    if (!updated.affectedRows) throw new Error(`Could not activate application account ${app.id}`);
  } else {
    const email = app.email || `${app.phone}@hotbando.co.tz`;
    const [created] = await executor.execute(
      `INSERT INTO users (name, email, phone_number, password, role, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, 1, NOW())`,
      [app.name, email, app.phone, app.password_hash, app.role]
    );
    userId = created.insertId;
    if (!userId) throw new Error(`Could not create application account ${app.id}`);
  }

  await executor.execute(
    'INSERT INTO wallets (user_id, balance, total_deposited, created_at) VALUES (?, 0, 0, NOW()) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)',
    [userId]
  );
  const [result] = await executor.execute(
    'UPDATE applications SET user_id = ?, status = "approved" WHERE id = ?',
    [userId, app.id]
  );
  if (!result.affectedRows) throw new Error(`Could not mark application ${app.id} approved`);
  return userId;
}

async function fulfillApplicationFee(executor, orderReference, extra) {
  if (!extra.application_id) throw new Error('Application fee has no application identifier');
  const [apps] = await executor.execute(
    'SELECT * FROM applications WHERE id = ? AND order_reference = ? FOR UPDATE',
    [extra.application_id, orderReference]
  );
  if (!apps.length) throw new Error(`Application ${extra.application_id} for payment ${orderReference} does not exist`);
  const app = apps[0];
  if (app.status === 'rejected' || app.status === 'payment_failed') {
    throw new Error(`Application ${app.id} is not eligible for paid activation (${app.status})`);
  }
  const userId = await createApplicationAccount(executor, app);
  return { applicationId: app.id, userId, message: 'Malipo yamekamilika na akaunti imeundwa.' };
}

module.exports = { createApplicationAccount, fulfillApplicationFee };
