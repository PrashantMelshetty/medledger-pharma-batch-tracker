import 'dotenv/config';

const mode = (process.env.DB_MODE || 'sqlite').toLowerCase();

let queryImpl;
let withTransactionImpl;

if (mode === 'oracle') {
  const oracle = await import('./oracle-db.js');
  queryImpl = oracle.query;
  withTransactionImpl = oracle.withTransaction;
  console.log('Database Mode: Oracle Database');
} else {
  const sqlite = await import('./sqlite-db.js');
  queryImpl = sqlite.query;
  withTransactionImpl = sqlite.withTransaction;
  console.log('Database Mode: SQLite (Local Fallback)');
}

export async function query(sql, binds = {}, options = {}) {
  return await queryImpl(sql, binds, options);
}

export async function withTransaction(work) {
  return await withTransactionImpl(work);
}
