# Arquitectura del Sistema y Despliegue en Railway

## 1. Visión General

El sistema evoluciona el prototipo estático original (HTML/JS sobre `localStorage`) hacia una arquitectura full-stack de producción en tres capas desplegada en Railway:

```text
Navegador (Móvil / Tablet / Escritorio)
   │  HTTPS (TLS gestionado por Railway)
   ▼
Servicio Web `quillen` (FastAPI + Uvicorn + SPA /static)
   ├── API Pública (/api/catalog, /api/pricing/calculate, /api/budgets, /api/orders, /api/quotes, /api/regret)
   ├── Generador PDF (/api/budgets/{number}/pdf via ReportLab)
   ├── Webhooks Meta (/api/webhooks/whatsapp)
   ├── Panel Protegido (/api/auth/*, /api/admin/* con JWT + RBAC + AuditLog)
   ├── Sincronizador Diario Dólar BNA (bna.com.ar -> fallback dolarapi.com/v1/dolares/oficial)
   └── Healthcheck (/health)
   │  Red privada interna Railway (${{Postgres.DATABASE_URL}})
   ▼
PostgreSQL Gestionado en Railway (`Postgres`)
   └── 20 tablas relacionales + migraciones Alembic + secuencias atómicas
```

## 2. Decisiones Técnicas y Migración Controlada

- **Abandono de `localStorage` como persistencia comercial:** Todos los productos, variantes, precios, stock, cotizaciones BNA, presupuestos, pedidos, documentación SEDRONAR, solicitudes por volumen, arrepentimientos, usuarios y auditorías residen exclusivamente en PostgreSQL. El navegador únicamente conserva conveniencias no autoritativas (preferencia de cookies, ítems temporales en `sessionStorage` y datos opcionales de formulario en dispositivo).
- **Motor de cálculo autoritativo en backend:** El endpoint `POST /api/pricing/calculate` y la emisión de presupuestos/pedidos consultan precios, alícuotas de IVA (21%, 10,5%, 0%), reglas de descuento por volumen y umbral de envío gratis directamente desde PostgreSQL con aritmética `Decimal` (`ROUND_HALF_UP`). Nunca se confía en precios enviados desde el cliente.
- **Preservación de identidad visual:** Se conservó el logotipo (`static/logo.png`), paleta cromática, tipografías (`Plus Jakarta Sans`, `Instrument Serif`, `JetBrains Mono`) y layout de alto impacto del prototipo, eliminando la cinta de demo y mejorando accesibilidad y responsividad. Los archivos originales del prototipo se preservan en `legacy_prototype/` y `src/`.

## 3. Variables de Entorno

| Variable | Obligatoria | Descripción |
|---|---|---|
| `DATABASE_URL` | Sí | Cadena PostgreSQL (`${{Postgres.DATABASE_URL}}` en Railway). |
| `APP_ENV` | Sí | `production`, `development` o `test`. |
| `JWT_SECRET_KEY` | Sí | Clave criptográfica (>=32 chars, ideal 64+) para firma HS256 de tokens JWT. |
| `CORS_ORIGINS` | Sí | Orígenes permitidos separados por coma (ej. `https://quillen-production.up.railway.app`). |
| `INITIAL_ADMIN_EMAIL` | Seed | Correo del Super Administrador inicial (solo si la tabla `users` está vacía). |
| `INITIAL_ADMIN_PASSWORD` | Seed | Contraseña inicial (hasheada con bcrypt cost 12; cambiar tras primer ingreso). |
| `BNA_SYNC_ENABLED` | No | `true` para habilitar la sincronización automática diaria del dólar BNA. |
| `BNA_SYNC_INTERVAL_HOURS` | No | Intervalo de sincronización en horas (default `12`). |
| `WHATSAPP_API_ENABLED` | Meta | `true` cuando Distrilab entregue las credenciales de Meta Business. |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta | Phone Number ID de Meta WhatsApp Business Cloud API. |
| `WHATSAPP_ACCESS_TOKEN` | Meta | Token permanente (System User) de Meta Cloud API. |
| `WHATSAPP_VERIFY_TOKEN` | Meta | Token de verificación del webhook `GET /api/webhooks/whatsapp`. |
| `WHATSAPP_APP_SECRET` | Meta | App Secret de Meta para validar firmas `X-Hub-Signature-256`. |
| `WHATSAPP_TEAM_NOTIFY_PHONE` | Meta | Teléfono interno del equipo para alertas de nuevos pedidos. |
| `WHATSAPP_PUBLIC_NUMBER` | Sí | Número de WhatsApp comercial para enlaces `wa.me` (`5493584867666`). |

## 4. Despliegue Automático en Railway (GitHub CI/CD)

1. El proyecto `quillen` (`838dc9ce-a95c-4ef9-ae24-73d1402cd7e9`), entorno `production` (`c3f811c2-1c0b-4113-a176-8a5ff873a9f8`), ejecuta dos servicios:
   - Servicio web **`quillen`** (`2523f0df-8abc-4971-a652-d6842c55f713`) — builder `RAILPACK` (Python 3.12), dominio público `https://quillen-production.up.railway.app`, región `us-west2` (1 réplica).
   - Base de datos **`Postgres`** (`393ce1fc-045d-48e0-9780-08e3670adb7e`) — imagen `ghcr.io/railwayapp-templates/postgres-ssl:18`, volumen persistente `postgres-volume` (`14dced11-3415-48f5-8e51-3d36c3ed6cf3`, 5 GB con `allowOnlineResize: true`) montado en `/var/lib/postgresql/data`, conectada exclusivamente por red privada (`${{Postgres.DATABASE_URL}}`).
2. **Trigger automático de GitHub (`69042960-466f-46b6-9c84-c1a4ee3266db`):**
   - Repositorio: `alemanlorenzo92-rgb/quillen`
   - Rama de producción: `main`
   - Cada `git push` a `main` dispara automáticamente build, migración y deploy sin intervención manual.
3. Comando de arranque configurado en `railway.toml` y `Procfile`:
   ```bash
   alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}
   ```
4. Al iniciar, `lifespan` ejecuta el seed idempotente (`app/services/seed.py`) que crea roles, administrador inicial (si no hay usuarios), configuración comercial, secuencias y los 46 productos / 58 variantes sin sobrescribir ni perder datos existentes en PostgreSQL.
5. Railway valida `/health` (conectividad real con PostgreSQL) antes de conmutar tráfico, manteniendo la versión anterior activa hasta que el nuevo despliegue está listo (zero-downtime deploy).
6. **Backups y almacenamiento de archivos:**
   - Los snapshots automáticos nativos de volúmenes en Railway requieren plan **Railway Pro**; en plan Hobby/Personal se dispone del script portable `scripts/backup_db.py` (ejecutable por cron/CI) hasta activar Railway Pro.
   - Las imágenes del catálogo inicial provienen de URLs externas y las subidas locales/constancias se guardan en `UPLOAD_DIR` (`uploads/`). Para persistencia entre redeploys de archivos subidos desde el panel, adjuntar un Railway Volume en `/app/uploads` o un Railway Bucket S3.
