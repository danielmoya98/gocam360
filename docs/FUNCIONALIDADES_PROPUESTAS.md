# Funcionalidades fáciles que aportan valor

Ordenadas por valor ÷ esfuerzo. Todas reutilizan lo que ya existe (Supabase, Cloudinary, jsPDF, Realtime, marca blanca).
Esfuerzo: **S** = medio día, **M** = 1–2 días.

| # | Funcionalidad | Para quién | Esfuerzo | Por qué vale la pena |
|---|---|---|:-:|---|
| 1 | **Duplicar evento** | Dueño | S | Copia marcos, cuotas, texto impreso, fondo y efecto de video en un clic. Los eventos se parecen mucho entre sí. |
| 2 | **Tarjetas QR para mesas en PDF** | Operador | S | jsPDF ya está instalado. Una hoja A4 con 4 tarjetas plegables (QR, nombre del evento y "Escanea y llévate tu foto impresa"). Hoy el QR se imprime a mano. |
| 3 | **Cuenta regresiva 3-2-1 al tomar la foto** | Invitado | S | Las fotos salen mejor y la experiencia se siente "de cabina". Solo frontend. |
| 4 | **Mensajes de los invitados en el muro** | Invitado y anfitrión | M | Un campo "Deja un mensaje para los novios" que aparece entre las fotos. Es una tabla nueva con moderación (el flujo ya existe). Muy pedido en bodas. |
| 5 | **Enlace de estadísticas en vivo para el anfitrión** | Anfitrión | S | Página pública con token (como la galería): fotos, impresiones e invitados en tiempo real. El cliente siente que paga por algo medible. |
| 6 | **Plantillas de evento por tipo** (Boda, XV, Corporativo) | Dueño | S | Valores por defecto de cuotas, texto y efecto al crear. Combina con el n.º 1. |
| 7 | **Reimprimir / imprimir doble desde el operador** | Operador | S | El backend ya permite volver un trabajo a `PENDING`. Falta un botón "Imprimir otra copia" que respete la cuota. |
| 8 | **Encuesta de satisfacción al anfitrión** | Dueño | S | Al día siguiente, WhatsApp con enlace a 3 preguntas. Las respuestas van al CRM como testimonio real para la landing. |
| 9 | **Galería instalable (PWA) y "Agregar a inicio"** | Invitado | S | Manifest + íconos con la marca blanca. La galería queda en el celular del invitado (más visitas = más clientes). |
| 10 | **Calendario de eventos** | Dueño y operadores | M | Vista mensual sobre `events.event_date` y operador asignado. Evita choques de fechas y equipos. |
| 11 | **Marca de agua opcional en la galería digital** | Dueño | S | Logo de la marca blanca vía overlay de Cloudinary en la URL de vista (no en la impresión). Publicidad gratis cada vez que se comparte una foto. |
| 12 | **Exportar clientes potenciales a CSV** | Dueño | S | Para pasarlos a la agenda o al CRM que ya use el negocio. |

## Recomendación

Empezar por **1, 2 y 3**: tres medios días, impacto inmediato en la operación de cada evento y ningún cambio de seguridad.
Luego **4 y 5**, que son lo que más diferencia el producto frente a un photo booth tradicional y alimentan la landing (`/producto`) con argumentos reales.

## Ya resuelto en este bloque
- Landing de venta pública en `/producto` (usa la marca blanca: nombre, WhatsApp, Instagram y sitio web).
- Paleta de comandos con eventos (proyectar muro, abrir galería), temas y atajos `G + letra`.
