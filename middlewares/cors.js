import cors from "cors";

// El header Origin es solo esquema://host[:puerto]: nunca incluye la ruta.
const ACCEPTED_ORIGINS = [
  "https://victoriaseguros.es",
  "http://victoriaseguros.es",
  "https://www.victoriaseguros.es",
  "http://www.victoriaseguros.es",
  "http://localhost:3000",
  "http://localhost:5173"
];

export const corsMiddleware = ({ acceptedOrigins = ACCEPTED_ORIGINS } = {}) =>
  cors({
    origin: (origin, callback) => {
      // Peticiones sin Origin (curl, Postman, server-to-server)
      if (!origin) return callback(null, true);

      if (acceptedOrigins.includes(origin)) return callback(null, true);

      console.log("Origen rechazado:", origin);
      // false, no un Error: responde sin cabeceras CORS en vez de tumbar
      // el preflight con un 500 y ocultar la causa real.
      return callback(null, false);
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
    optionsSuccessStatus: 204
  });
