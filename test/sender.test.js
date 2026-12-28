import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { SMTPServer } from 'smtp-server';

const PORT = 18080;
const mails = [];
let smtp;
let app;
let ip = 1;

const valid = {
  name: 'Ana Prueba', email: '', phone: '600 000 000', insuranceType: 'hogar',
  message: 'Hola <b>mundo</b>', consent: true
};

// Cada test usa su propia IP para no compartir el límite de envíos.
const send = (body, from = `10.0.0.${ip++}`) => fetch(`http://127.0.0.1:${PORT}/sender`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from },
  body: JSON.stringify(body)
});

before(async () => {
  smtp = new SMTPServer({
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    onAuth: (_auth, _session, done) => done(null, { user: 'test' }),
    onData(stream, session, done) {
      let raw = '';
      stream.on('data', (chunk) => { raw += chunk; });
      stream.on('end', () => {
        mails.push({ raw, to: session.envelope.rcptTo.map((r) => r.address) });
        done();
      });
    }
  });
  smtp.listen(0, '127.0.0.1');
  await once(smtp.server, 'listening');

  app = spawn(process.execPath, ['app.js'], {
    env: {
      ...process.env, PORT, SMTP_HOST: '127.0.0.1', SMTP_PORT: smtp.server.address().port,
      SMTP_USER: 'web@example.com', SMTP_PASS: 'test', SMTP_INSECURE: 'true',
      MAIL_FROM: 'web@example.com', MAIL_TO: 'agente@example.com', RATE_LIMIT_MAX: '5'
    },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  for await (const chunk of app.stdout) {
    if (String(chunk).includes('Servidor corriendo')) break;
  }
});

after(() => {
  app.kill();
  smtp.close();
});

test('envía al buzón fijo aunque el cliente pida otro, sin exigir email', async () => {
  const res = await send({ ...valid, to: 'victima@example.com' });
  assert.equal(res.status, 200);
  assert.deepEqual(mails.at(-1).to, ['agente@example.com']);
  assert.doesNotMatch(mails.at(-1).raw, /victima/);
  assert.match(mails.at(-1).raw, /&lt;b&gt;/);
});

test('pone el email del cliente como respuesta', async () => {
  assert.equal((await send({ ...valid, email: 'ana@example.com' })).status, 200);
  assert.match(mails.at(-1).raw, /Reply-To: ana@example\.com/i);
});

test('rechaza datos inválidos con mensajes para el formulario', async () => {
  const count = mails.length;
  const res = await send({ ...valid, phone: 'abc', consent: false });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).errors.length, 2);
  assert.equal(mails.length, count);
});

test('descarta en silencio lo que rellena el campo trampa', async () => {
  const count = mails.length;
  assert.equal((await send({ ...valid, website: 'spam' })).status, 200);
  assert.equal(mails.length, count);
});

test('limita los envíos por IP', async () => {
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await send({ ...valid, phone: 'x' }, '10.9.9.9')).status);
  assert.deepEqual(codes, [400, 400, 400, 400, 400, 429]);
});

test('devuelve 502 si el SMTP no responde', async () => {
  await new Promise((resolve) => smtp.close(resolve));
  assert.equal((await send(valid)).status, 502);
});
