# Jon AI en Cloudflare

La web y la API usan [jon-ai.jon-contabilidad.workers.dev](https://jon-ai.jon-contabilidad.workers.dev). El plan gratuito tiene límites de solicitudes, CPU y almacenamiento. El consumo de OpenAI y Gemini se factura o limita por separado según el proveedor.

D1 aloja las cuentas y las conversaciones de la versión HTTPS. La base local de SQLite se mantiene en su instalación. El registro remoto requiere el código privado de invitación. Configura OPENAI_API_KEY y GEMINI_API_KEY como secretos de Workers. Los pasos de la app usan esa misma API. El IPA requiere firma personal para instalarse.

## Ollama en esta PC

Para iniciar el proceso ejecuta `node scripts/ollama-bridge.mjs` con Ollama abierto y un modelo ya descargado. En .env define JON_AI_ORIGIN, OLLAMA_MODEL y OLLAMA_BRIDGE_KEY. El valor del puente debe coincidir con el secreto configurado en Cloudflare. Solo el proceso local conoce ese secreto. La PC se comunica por HTTPS y Ollama conserva su escucha local. El puente admite texto y requiere que la PC esté despierta. Los trabajos vencen en 45 segundos. Por cada consulta queda un registro temporal en D1, que se borra al completar la espera o al limpiar trabajos vencidos.

## Diagnóstico

GET /api/v1/health indica los proveedores configurados y si el puente informó actividad recientemente. La respuesta de error contiene `error`, `code` y `requestId`. La referencia que aparece en la app se puede buscar en los registros de Cloudflare. Los registros del servidor guardan el tipo de incidente, el proveedor y el estado HTTP, sin guardar el prompt, las claves ni el documento.

Los PDF se procesan en web y móvil con PDF.js. Se envía el texto extraído, con el mismo límite de páginas que la API local. Usa **Iniciar sesión** para salir del modo de demostración y leer los proveedores disponibles en ese momento.
