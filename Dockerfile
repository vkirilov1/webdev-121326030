# The Lab booking app as one image: Node 22 on Alpine Linux, production dependencies only.
# Build: docker build -t labbooking .
# Run:   docker run --rm -it -p 3000:3000 --env-file .env labbooking

# One stage is enough: there is no build step, and bcrypt ships a ready-made binary for Alpine.
FROM node:22-alpine

# Production mode: Express runs leaner, and the session cookie gets the Secure flag (HTTPS only).
ENV NODE_ENV=production
WORKDIR /app

# The dependency lists first, on their own: Docker reuses this layer (and the installed
# packages) on every build where only the source code changed.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Then the code. .dockerignore keeps .env, .git, node_modules and the tests out.
COPY . .

# Run as the unprivileged "node" user that the image provides, not as root.
USER node

# Documents the default port; Render sets PORT and the app listens on whatever it says.
EXPOSE 3000

# The same program npm start runs, started directly so that it receives SIGTERM itself
# (npm would sit in between). There is no .env inside the image: the platform supplies the variables.
CMD ["node", "src/server.js"]
