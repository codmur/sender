import 'dotenv/config';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import nodemailer from 'nodemailer';
import z from 'zod';
import { corsMiddleware } from './middlewares/cors.js';

const { SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_TO } = process.env;
const PORT = process.env.PORT ?? 1234;
const SMTP_PORT = Number(process.env.SMTP_PORT ?? 465);
const MAIL_FROM = process.env.MAIL_FROM || SMTP_USER;
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX ?? 5);

const missing = Object.entries({ SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_TO })
  .filter(([, value]) => !value)
  .map(([key]) => key);
if (missing.length) {
  console.error(`Faltan variables de entorno: ${missing.join(', ')}`);
  process.exit(1);
}

const transporter = nodemailer.createTransport({
  host: SMTP_HOST,
  port: SMTP_PORT,
  secure: SMTP_PORT === 465,
  // En el resto de puertos se exige STARTTLS para no mandar la clave en claro.
  // SMTP_INSECURE solo existe para los tests con un servidor local.
  requireTLS: SMTP_PORT !== 465 && process.env.SMTP_INSECURE !== 'true',
  auth: { user: SMTP_USER, pass: SMTP_PASS },
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000
});

const INSURANCE_LABELS = {
  salud: 'Salud',
  coche: 'Coche o moto',
  decesos: 'Decesos',
  hogar: 'Hogar',
  vida: 'Vida',
  mascotas: 'Mascotas',
  otros: 'Otros'
};

const PHONE_RE = /^[0-9+\-\s().]{7,20}$/;

// Los formularios suelen mandar el checkbox como string.
const booleanish = z.preprocess((v) => {
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}, z.boolean({ required_error: 'El consentimiento debe ser verdadero o falso.' }));

const formSchema = z.object({
  name: z.string().trim().min(3, 'El nombre debe tener entre 3 y 50 caracteres.')
    .max(50, 'El nombre debe tener entre 3 y 50 caracteres.'),
  // El email es opcional en el formulario y llega como cadena vacía.
  email: z.union([
    z.literal(''),
    z.string().trim().toLowerCase().email('El correo electrónico es inválido.')
  ]).default(''),
  phone: z.string().trim().regex(PHONE_RE, 'El teléfono es inválido.'),
  insuranceType: z.enum(Object.keys(INSURANCE_LABELS), {
    errorMap: () => ({ message: 'El tipo de seguro seleccionado no es válido.' })
  }),
  message: z.string().trim().max(1000, 'El mensaje no debe superar los 1000 caracteres.').default(''),
  consent: booleanish.refine((v) => v === true, {
    message: 'Debes aceptar la política de privacidad para continuar.'
  }),
  submittedAt: z.string().trim().max(40).optional(),
  source: z.string().trim().max(50).optional()
});

const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const buildMail = (data) => {
  const insurance = INSURANCE_LABELS[data.insuranceType];
  const rows = [
    ['Seguro', insurance],
    ['Nombre', data.name],
    ['Teléfono', data.phone],
    ['Email', data.email || 'No indicado'],
    ['Mensaje', data.message || 'Sin mensaje'],
    ['Consentimiento', 'Política de privacidad aceptada'],
    ['Fecha', data.submittedAt || new Date().toISOString()],
    ['Origen', data.source || 'web']
  ];

  return {
    from: { name: 'Web Victoria Seguros', address: MAIL_FROM },
    // Fijo en el servidor: si lo eligiera el navegador, cualquiera podría
    // usar esta cuenta para mandar spam.
    to: MAIL_TO,
    replyTo: data.email || undefined,
    subject: `Solicitud de seguro (${insurance}): ${data.name.replace(/\s+/g, ' ')}`,
    text: rows.map(([label, value]) => `${label}: ${value}`).join('\n'),
    html: `<table cellpadding="6">${rows.map(([label, value]) =>
      `<tr><th align="left" valign="top">${label}</th><td>${escapeHtml(value).replace(/\n/g, '<br>')}</td></tr>`
    ).join('')}</table>`
  };
};

const senderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: { errors: ['Has enviado demasiadas solicitudes. Espera unos minutos o llámanos.'] }
});

const app = express();
// Un proxy por delante (Traefik): sin esto todas las visitas compartirían IP.
app.set('trust proxy', 1);
app.use(corsMiddleware());
app.use(express.json({ limit: '20kb' }));

app.get('/', (_req, res) => {
  res.status(200).json({ message: 'Bien' });
});

app.post('/sender', senderLimiter, async (req, res) => {
  // Campo trampa invisible: solo lo rellenan los bots. Se responde como si
  // hubiera ido bien para no darles pistas.
  if (req.body?.website) {
    return res.status(200).json({ message: 'Solicitud enviada correctamente' });
  }

  const parsed = formSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Datos inválidos',
      errors: parsed.error.errors.map((e) => e.message)
    });
  }

  try {
    await transporter.sendMail(buildMail(parsed.data));
    return res.status(200).json({ message: 'Solicitud enviada correctamente' });
  } catch (error) {
    console.error('Error SMTP:', error.code, error.message);
    return res.status(502).json({ error: 'No se pudo enviar la solicitud' });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en el puerto ${PORT}`);
});
