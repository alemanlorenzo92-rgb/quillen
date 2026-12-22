# WhatsApp Business Cloud API (Meta), Matriz R01–R21 y Pendientes

## 1. Integración con WhatsApp Business API Oficial de Meta

La integración está implementada de punta a punta en `app/services/whatsapp.py` y `app/routers/webhooks.py`:

- **Verificación de Webhook:** `GET /api/webhooks/whatsapp` (valida `hub.mode=subscribe` y `WHATSAPP_VERIFY_TOKEN`).
- **Recepción de Mensajes:** `POST /api/webhooks/whatsapp` (valida firma `X-Hub-Signature-256` con `WHATSAPP_APP_SECRET` si está configurado).
- **Detección automática:** Extrae `P-XXXXXX` o `DL-XXXXXX` del mensaje entrante, consulta el pedido en PostgreSQL y determina si contiene productos marcados como `is_controlled` (SEDRONAR/RENPRE).
- **Alcance estricto (2 respuestas automáticas acordadas):**
  1. **Pedido normal:** Confirma recepción, resume total USD + IVA, informa confirmación de stock, factura y datos de pago (transferencia o Mercado Pago) y pregunta confirmación.
  2. **Pedido con controlados:** Confirma recepción, enumera los artículos controlados SEDRONAR/RENPRE, solicita la constancia de inscripción vigente y aclara que los productos comunes pueden avanzar en paralelo.
- **Seguridad operativa:** Deduplicación por `idempotency_key` y `meta_message_id` (sin respuestas repetidas), notificación al equipo (`team_notify`), manejo de errores y reintento seguro desde el panel.

### Pasos para Activar en Producción cuando Distrilab Entregue Credenciales
1. Verificar cuenta comercial en **Meta Business Manager** y vincular el número de WhatsApp de Distrilab en **WhatsApp Business Cloud API**.
2. Aprobar las dos plantillas de respuesta acordadas si se requiere envío fuera de ventana de 24 h.
3. Configurar el Webhook en Meta apuntando a `https://<dominio-distrilab>/api/webhooks/whatsapp` con el `Verify Token` elegido.
4. Cargar en Railway (Variables del servicio `quillen`):
   - `WHATSAPP_API_ENABLED=true`
   - `WHATSAPP_PHONE_NUMBER_ID=<id>`
   - `WHATSAPP_ACCESS_TOKEN=<token permanente>`
   - `WHATSAPP_VERIFY_TOKEN=<token webhook>`
   - `WHATSAPP_APP_SECRET=<app secret>`
   - `WHATSAPP_TEAM_NOTIFY_PHONE=<teléfono del equipo>`

## 2. Cumplimiento de los 21 Requisitos (Propuesta Comercial R01–R21)

| Req. | Descripción | Estado | Implementación Verificada |
|---|---|---|---|
| **R01** | Navegación y búsqueda por nombre/código | Cumplido | `/api/catalog`, categorías, novedades, ofertas, controlados y sugerencias instantáneas. |
| **R02** | Ficha completa, variantes y carrito | Cumplido | Modal de ficha con fotos, SKU, tabla de variantes, plazos, volumen y carrito persistente. |
| **R03** | Disponibilidad (`ok`/`confirm`/`out`) | Cumplido | Pills con color y texto; productos `out` bloquean agregado y abren consulta de reposición. |
| **R04** | Pedido sin cuenta obligatoria | Cumplido | Compra sin registro obligatorio + opción de recordar datos en dispositivo. |
| **R05** | Datos del pedido e institución | Cumplido | Nombre, institución, CUIT/DNI, IVA, expediente/OC, facturar a otra entidad, localidad, entrega y notas. |
| **R06** | Registro en panel con presupuesto | Cumplido | Todo pedido se guarda en PostgreSQL junto con su presupuesto inmutable. |
| **R07** | USD principal + referencia ARS | Cumplido | Visible en catálogo, ficha, carrito, presupuesto PDF y mensaje WhatsApp. |
| **R08** | Dólar BNA diario + manual + snapshot | Cumplido | Sincronización automática BNA/DolarAPI, fallback manual autorizado y snapshot congelado en presupuestos. |
| **R09** | IVA 21% y 10,5% mezclados | Cumplido | Motor `Decimal` discrimina IVA por alícuota dentro del mismo carrito, PDF y pedido. |
| **R10** | Presupuesto PDF numerado válido 15 días | Cumplido | ReportLab A4 real (`/api/budgets/{number}/pdf`), numeración atómica `P-XXXXXX`. |
| **R11** | Cotización por volumen / licitación | Cumplido | Formulario público `POST /api/quotes` + gestión y respuesta en panel (`/api/admin/quotes`). |
| **R12** | Botón Enviar por WhatsApp | Cumplido | Guarda en PostgreSQL primero (`POST /api/orders`) con idempotencia y abre `wa.me` armado. |
| **R13** | Revisión interna en panel | Cumplido | Edición de cantidades confirmadas, faltantes, habilitaciones e historial de cambios. |
| **R14** | Estados de pedido | Cumplido | `Recibido`, `Confirmado`, `Facturado`, `Pagado`, `Despachado`, `Cancelado`. |
| **R15** | Productos controlados SEDRONAR/RENPRE | Cumplido | Administrables desde panel; alerta en catálogo/carrito, mensaje específico y revisión de constancias. |
| **R16** | Pedidos mixtos | Cumplido | Separa comunes y controlados en mensaje y panel; `common_items_can_proceed=true`. |
| **R17** | WhatsApp en web + 2 respuestas automáticas | Implementado (credenciales Meta pendientes) | Webhooks, firma HMAC, deduplicación, reintentos y las 2 respuestas exactas listas para activar. |
| **R18** | Factura y cobro fuera de web | Cumplido | Registro de N.º de factura y medio de pago en panel; sin cobro online en tienda. |
| **R19** | Modalidades de entrega | Cumplido | Domicilio, Retiro en Río Cuarto, Transporte habitual y A convenir. |
| **R20** | Envío gratis editable + barra | Cumplido | Umbral, zonas y exclusiones editables desde panel; barra en tiempo real. |
| **R21** | Andreani / flete por WhatsApp | Cumplido | Flete coordinado por WhatsApp y registrable en ARS en el panel (API Andreani opcional a futuro). |

## 3. Requisitos Pendientes de Aporte Externo del Cliente (Distrilab)

1. **Dominio propio:** Delegación DNS para apuntar el dominio de Distrilab (ej. `www.distrilab.com.ar`) al servicio `quillen` en Railway (SSL automático).
2. **Credenciales Meta Business / WhatsApp Cloud API:** Número oficial verificado en Meta, Phone Number ID, System User Access Token, App Secret y aprobación de las 2 plantillas.
3. **Validación comercial final:** Confirmar CUIT oficial de Distrilab para pie de PDF, lista definitiva de productos alcanzados por SEDRONAR/RENPRE, umbrales finales de envío gratis / volumen y fotos/precios adicionales fuera de los 46 productos iniciales.
4. **Rotación de credenciales iniciales:** Cambiar la contraseña inicial del administrador al primer ingreso y revocar el Railway Account Token temporal utilizado durante el despliegue.
