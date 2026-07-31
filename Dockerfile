# =============================================================================
# MazadTN Backend - Dockerfile
# NestJS application - Multi-stage build
# =============================================================================

# ---- Build Stage ----
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install all dependencies (including devDependencies for build)
# npm install (pas npm ci) car package-lock.json peut ne pas inclure les nouvelles dépendances
RUN npm install --legacy-peer-deps

# Copy source code
COPY . .

# Build TypeScript to JavaScript
RUN npm run build

# ---- Production Stage ----
FROM node:20-alpine AS production

WORKDIR /app

# Install dumb-init, curl, and Chromium for Puppeteer (bilingual PDF generation)
# + Arabic fonts for RTL PV rendering
# SAFE: if Chromium absent at runtime → PdfGenerationService falls back to pdfkit
RUN apk add --no-cache \
    dumb-init \
    curl \
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont \
    font-noto-arabic \
    font-noto

# Puppeteer: use system Chromium, do NOT download bundled version
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nestjs -u 1001

# Copy package files
COPY package*.json ./

# Install production dependencies only
RUN npm install --only=production --legacy-peer-deps && \
    npm cache clean --force

# Copy compiled JS from builder
COPY --from=builder /app/dist ./dist

# Change ownership
RUN chown -R nestjs:nodejs /app

USER nestjs

# Build provenance (Sprint 1.3) — lie l'image au commit source (traçabilité).
# Passer --build-arg SOURCE_COMMIT=<sha> au build. Aucun secret dans les labels.
ARG SOURCE_COMMIT=unknown
LABEL org.opencontainers.image.revision=$SOURCE_COMMIT
LABEL org.opencontainers.image.source="https://github.com/sqlcab-debug/mazadtn-backend"
ENV SOURCE_COMMIT=$SOURCE_COMMIT

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD curl -f http://localhost:3000/health || exit 1

# Start the application
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main"]
