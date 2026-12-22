# Manual de Uso · Tienda Pública y Panel Administrativo

## 1. Circuito del Cliente (Tienda Pública)

1. **Navegación y búsqueda:** Filtrar por categoría, subcategoría, Novedades, Ofertas, Controlados o buscar por nombre y código SKU en la barra fija superior.
2. **Precios claros:** Cada ficha y tarjeta muestra precio en **USD + IVA** (21% o 10,5%), precio promocional por volumen, total final con IVA y referencia estimada en pesos al dólar BNA del día.
3. **Carrito inteligente:** Muestra en tiempo real la barra de progreso hacia **envío gratis** y hacia **descuento por volumen**, discrimina IVA por alícuota y advierte si hay productos controlados (SEDRONAR/RENPRE) o con disponibilidad "A confirmar".
4. **Presupuesto PDF formal:** Desde el carrito o el checkout, el botón **Descargar presupuesto oficial (PDF)** genera un presupuesto numerado (`P-XXXXXX`) inmutable en PostgreSQL y descarga el archivo PDF listo para circuitos administrativos y licitaciones.
5. **Envío del pedido por WhatsApp:** Al presionar **Guardar pedido y enviar por WhatsApp**, el sistema persiste primero el pedido (`DL-XXXXXX`) y su presupuesto (`P-XXXXXX`) en PostgreSQL, construye el mensaje (separando automáticamente productos comunes y controlados si corresponde) y abre WhatsApp con el mensaje completo. Si incluye controlados, también permite adjuntar la constancia SEDRONAR/RENPRE en PDF o imagen.
6. **Otras solicitudes:** Formularios reales en base de datos para **Cotización por volumen / licitación**, **Sumate como distribuidor** y **Botón de arrepentimiento**.

## 2. Panel Administrativo (`/#/admin`)

### Acceso y Seguridad
- Ingresar con correo y contraseña del equipo.
- **Recomendación obligatoria:** Tras el primer ingreso con la cuenta inicial (`admin@distrilab.com.ar`), usar el botón **Cambiar contraseña** en la esquina superior derecha.

### Módulos del Panel
- **Dashboard:** KPIs operativos en tiempo real (pedidos nuevos, controlados pendientes, cotizaciones abiertas, productos activos/sin stock, dólar BNA vigente y estado de Meta WhatsApp API).
- **Pedidos:** Búsqueda y filtrado por estado (`Recibido`, `Confirmado`, `Facturado`, `Pagado`, `Despachado`, `Cancelado`) y filtro de pedidos con controlados. Desde **Gestionar** se editan cantidades confirmadas y estado por ítem, se aprueban/rechazan constancias SEDRONAR/RENPRE, se registra factura, medio de pago, flete ARS, guía de despacho, notas internas y se dispara o copia la respuesta de WhatsApp.
- **Productos y categorías:** Alta, edición y desactivación de productos, gestión de múltiples presentaciones/variantes con SKU y precio USD, carga de imágenes, IVA, disponibilidad, plazo, novedades, ofertas y marca de producto controlado SEDRONAR/RENPRE.
- **Dólar y configuración:** Botón **Actualizar desde Banco Nación ahora**, carga de **Tasa manual autorizada** ante fallos de fuente externa, historial de cotizaciones y edición completa de umbrales de envío gratis, zonas/exclusiones, descuento por volumen, validez y condiciones legales.
- **Cotizaciones:** Gestión y respuesta de solicitudes por volumen, consultas y altas de distribuidor, más visualización de solicitudes de arrepentimiento.
- **WhatsApp API:** Monitoreo del estado de conexión Meta, historial de eventos inbound/outbound y botón **Reintentar** para envíos fallidos o pendientes.
- **Usuarios y auditoría:** Creación y activación/desactivación de usuarios con roles (`Super Administrador`, `Administrador Comercial`, `Ventas / Atención`, `Depósito / Logística`) y consulta del registro de auditoría administrativa.
