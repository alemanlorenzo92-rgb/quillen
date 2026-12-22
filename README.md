# Distrilab · Plataforma Comercial Full-Stack (Producción)

Sistema web completo de catálogo comercial, presupuestos formales en PDF, pedidos por WhatsApp, gestión de productos controlados SEDRONAR/RENPRE, integración preparada con WhatsApp Business Cloud API (Meta) y panel administrativo protegido sobre **PostgreSQL en Railway**.

- **Producción:** https://quillen-production.up.railway.app
- **Health Check:** https://quillen-production.up.railway.app/health
- **Panel Administrativo:** https://quillen-production.up.railway.app/#/admin
- **Repositorio base:** `alemanlorenzo92-rgb/quillen`

## Stack Tecnológico

- **Backend:** Python 3.12+ · FastAPI · Uvicorn · Pydantic v2
- **Base de datos:** PostgreSQL (Railway Managed Postgres) · SQLAlchemy 2.0 · psycopg3 · Alembic
- **PDFs reales:** ReportLab (generación binaria A4 desde snapshots inmutables en PostgreSQL)
- **Seguridad:** bcrypt (cost 12), JWT (HTTP-only cookie + Bearer), RBAC por roles y permisos, rate limiting, headers de seguridad, validación de archivos y auditoría administrativa.
- **Frontend:** SPA responsive (celular, tablet y escritorio) con HTML5, CSS3 (identidad visual Distrilab) y JavaScript modular conectado 100% a la API REST.

## Instalación Local

```bash
python -m venv .venv
# Windows:
.venv\Scripts\activate
# Linux/macOS:
source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Configurar DATABASE_URL y JWT_SECRET_KEY en .env

alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

## Ejecución de Pruebas

```bash
python -m pytest -v
```

## Documentación Detallada

- [Arquitectura y Despliegue en Railway](docs/ARQUITECTURA.md)
- [Esquema de Base de Datos PostgreSQL y Backups](docs/BASE_DE_DATOS.md)
- [Manual de Uso del Panel Administrativo](docs/MANUAL_Y_OPERACION.md)
- [WhatsApp Business API (Meta), Matriz R01–R21 y Pendientes del Cliente](docs/WHATSAPP_Y_PENDIENTES.md)
