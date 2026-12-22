# Base de Datos PostgreSQL, Migraciones y Backups

## 1. Modelo Relacional (20 Tablas)

Todas las tablas se gestionan mediante migraciones versionadas con **Alembic** (`alembic/versions/0001_initial_initial_distrilab_schema.py`).

| Grupo | Tablas | Detalles Clave |
|---|---|---|
| **Acceso y Auditoría** | `roles`, `users`, `audit_logs` | Roles (`superadmin`, `admin`, `ventas`, `deposito`), contraseñas con `bcrypt`, registro de cada acción administrativa con usuario, entidad, IP y payload. |
| **Catálogo** | `categories`, `products`, `product_variants`, `product_images` | Relación 1:N categoría→productos, 1:N producto→variantes, 1:N producto→imágenes. Restricciones CHECK en `iva_rate IN (0, 10.5, 21)`, `stock_status IN ('ok','confirm','out')` y `price_usd >= 0`. Flags `is_controlled`, `is_offer`, `is_new`, `is_active`. |
| **Comercial y Dólar** | `commercial_config`, `exchange_rates` | Umbral de envío gratis, zonas y exclusiones, mínimo y % de descuento por volumen, validez de presupuesto (15 días), textos legales/comerciales e historial de cotizaciones BNA automáticas y manuales con trazabilidad de fallos. |
| **Presupuestos Inmutables** | `document_sequences`, `budgets`, `budget_items` | Secuencias con bloqueo de fila `SELECT ... FOR UPDATE` (`P-000001`, `DL-000001`, `CV-0001`, `AR-00001`). Cada presupuesto congela cotización BNA, fecha, fuente, precios, IVA por línea, descuento por volumen, condiciones y datos del cliente: cambios futuros nunca alteran documentos emitidos. |
| **Pedidos y Controlados** | `customers`, `orders`, `order_items`, `order_status_history`, `controlled_documents` | Estados de pedido (`Recibido`, `Confirmado`, `Facturado`, `Pagado`, `Despachado`, `Cancelado`), estado de habilitación SEDRONAR/RENPRE separado (`No aplica`, `Pendiente documentación`, `En revisión`, `Aprobada`, `Rechazada`, `Parcial (comunes avanzan)`), flag `common_items_can_proceed`, `idempotency_key` único contra duplicados y revisión de constancias adjuntas. |
| **Solicitudes y WhatsApp** | `volume_quotes`, `regret_requests`, `whatsapp_events` | Cotizaciones por volumen/licitaciones/distribuidores, botón de arrepentimiento (Ley 24.240), y bitácora idempotente de eventos de WhatsApp Business API (inbound/outbound/team_notify, reintentos y deduplicación por `idempotency_key` y `meta_message_id`). |

## 2. Importación Segura del Catálogo Inicial

- Fuente oficial extraída del prototipo: `data/initial_catalog.json` (**46 productos reales y 58 variantes**, sin precios ni datos inventados).
- El importador `app/services/seed.py` verifica por `external_id` y `sku` antes de insertar, por lo que puede ejecutarse múltiples veces de forma segura sin duplicar ni pisar ediciones hechas desde el panel.

## 3. Estrategia de Backups y Recuperación

1. **Nivel Infraestructura (Railway PostgreSQL):**
   - Habilitar backups automáticos diarios en Railway (`Postgres -> Backups`) con retención de 30 días (según la propuesta comercial).
   - Permite restauración Point-in-Time / Snapshot directamente desde Railway.
2. **Nivel Lógico Portable (`scripts/backup_db.py`):**
   - Genera copias lógicas en JSON versionado de todas las tablas de negocio (sin incluir hashes de contraseñas ni secretos de entorno):
     ```bash
     python scripts/backup_db.py backup --out backups/distrilab_YYYYMMDD.json
     python scripts/backup_db.py verify --file backups/distrilab_YYYYMMDD.json
     ```
3. **Recuperación ante fallas:**
   - Ante un incidente en el contenedor web, Railway reinicia automáticamente (`ON_FAILURE`, hasta 5 reintentos) y valida `/health`.
   - Ante corrupción de datos, se restaura el último snapshot diario de PostgreSQL y se verifican migraciones con `alembic current`.
