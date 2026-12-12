const { createApp } = require('./app');

if (process.env.NODE_ENV === 'production' && process.env.AUTH_ENABLED !== 'true') {
  throw new Error('Set AUTH_ENABLED=true before starting the production server');
}

const port = Number(process.env.PORT) || 3001;
const host = process.env.HOST || '127.0.0.1';
const app = createApp();

app.listen(port, host, () => {
  console.log(`Expense manager API listening on ${host}:${port}`);
});
