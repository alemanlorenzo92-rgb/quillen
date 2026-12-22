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

## 4. Despliegue en Railway

1. El proyecto `quillen` ejecuta en el mismo entorno `production`:
   - Servicio web **`quillen`** (builder `RAILPACK`, Python 3.12).
   - Servicio de base de datos **`Postgres`** (red privada sin exposición TCP pública innecesaria).
2. Comando de arranque configurado en `railway.toml` y `Procfile`:
   ```bash
   alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}
   ```
3. Al iniciar, `lifespan` ejecuta el seed idempotente (`app/services/seed.py`) que crea roles, administrador inicial (si no hay usuarios), configuración comercial, secuencias y los 46 productos / 58 variantes sin sobrescribir datos existentes.
4. Railway valida `/health` (conectividad real con PostgreSQL) antes de completar el cambio de tráfico (zero-downtime deploy).
