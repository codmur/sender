# Usa la imagen oficial de Node.js 22 basada en Alpine
FROM node:22-alpine

# Establece el directorio de trabajo en el contenedor
WORKDIR /home/node/app

# Copia los archivos de dependencias
COPY package*.json ./

# Instala las dependencias de producción
RUN npm install --production

# Copia el resto de los archivos de la aplicación
COPY . .

# Expone el puerto en el que la aplicación escucha
EXPOSE 8080

# Comando por defecto para ejecutar la aplicación
CMD ["node", "app.js"]