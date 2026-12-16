# Nimbo AI

Asistente web y móvil para conversar sobre documentos y consultar resúmenes contables con distintos proveedores de IA.

[Abrir demostración](https://jon-ai.jon-contabilidad.workers.dev) · [Beta para Android e iPhone](https://github.com/Jonathan-stack-eng/jon-ai/releases/tag/v1.0.2-prueba-beta.1)

Construí una interfaz de chat en React para consultar documentos y explorar cifras de [Jon Contabilidad](https://github.com/Jonathan-stack-eng/jon-contabilidad). El mismo cliente se ejecuta en el navegador, Android e iOS mediante Capacitor.

![Nimbo AI en modo demostración con sugerencias para analizar documentos y comparar ingresos](.github/vista.png)

La demostración permite recorrer la interfaz con respuestas predefinidas. Las consultas a modelos requieren una sesión y un proveedor activo.

## Del archivo a la respuesta

- El [procesamiento de adjuntos](server/attachments.js) prepara los documentos. Una [prueba con PDF](test/pdf.test.js) verifica la extracción de texto.
- El [conector contable](server/accounting.js) calcula hasta doce meses de ingresos y gastos. El modelo recibe totales mensuales y el usuario conserva el control de la autorización.
- Los [adaptadores](server/providers.js) integran OpenAI y Gemini. Para Ollama diseñé un [puente](scripts/ollama-bridge.mjs) que solicita trabajos por HTTPS y mantiene el servidor del modelo en la red local.
- La [API de Cloudflare](cloud/worker.js) y el servidor Node.js ofrecen el mismo flujo de chat. Las [pruebas](test/cloud.test.js) cubren sesiones y errores de la API.

## Arranque

Requiere Node.js 24 y pnpm 11.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm start
```

Abre [Nimbo AI](http://127.0.0.1:3050). La demostración funciona sin cuentas ni proveedores y usa respuestas fijas. Para activar cuentas copia .env.example a .env y define JON_AI_INVITE con una cadena aleatoria de al menos 16 caracteres. Reinicia el servidor y usa esa invitación al registrarte. La API expira las sesiones al cabo de ocho horas. La interfaz vuelve a pedir acceso al recargar.

## Proveedores y archivos

| Proveedor | Configuración |
| --- | --- |
| [OpenAI](https://developers.openai.com/api/reference/resources/responses/methods/create) | OPENAI_API_KEY y, opcionalmente, OPENAI_MODEL |
| [Gemini](https://ai.google.dev/api/generate-content) | GEMINI_API_KEY y, opcionalmente, GEMINI_MODEL |
| [Ollama](https://docs.ollama.com/api/chat) | Ollama escuchando localmente y OLLAMA_MODEL con el nombre de un modelo ya instalado |

El selector muestra únicamente proveedores configurados. El modelo debe admitir imágenes para poder describirlas. Los formatos admitidos son PNG, JPEG y WebP. Los PDF necesitan texto seleccionable. El servidor usa hasta 15 páginas y 20.000 caracteres. Cada archivo debe pesar como máximo 4 MB.

Al enviar una consulta los adjuntos o los totales incluidos se procesan con el proveedor elegido. Nimbo AI almacena la pregunta y la respuesta, que puede reproducir parte de esos datos. Las imágenes, el PDF y el token contable quedan fuera del historial. Las conversaciones tienen un máximo de 50 turnos y cada cuenta admite hasta 100 conversaciones.

## Jon Contabilidad

Inicia sesión en [Jon Contabilidad](https://jon-contabilidad.jon-contabilidad.workers.dev/) desde el navegador. En las herramientas de desarrollador abre Aplicación → Almacenamiento de sesión y copia el valor de `jon-session`. Equivale a tu sesión contable. Pégalo únicamente en **Contabilidad** dentro de tu instalación de confianza de Nimbo AI. Al cerrar sesión en Jon Contabilidad el token se revoca. El asistente lee una vez el libro con tu permiso y añade hasta doce meses de ingresos y gastos agregados en USD. No tiene rutas para crear o modificar asientos. La respuesta sirve para explorar cifras y puede contener errores de interpretación.

## Estructura

| Carpeta | Contenido |
| --- | --- |
| web | Interfaz React y estilos |
| server | API, SQLite, conectores de modelos, documentos y lectura contable |
| test | Pruebas de integración con dobles de los proveedores |
| android, ios | Proyectos nativos mantenidos por Capacitor |

La API usa el prefijo `/api/v1` y solicitudes JSON. La sesión va en `Authorization: Bearer <token>`.

| Ruta | Método | Cuerpo |
| --- | --- | --- |
| /health | GET | — |
| /register | POST | email, password, invite |
| /login | POST | email, password |
| /logout | POST | — |
| /chats | GET | — |
| /chats/{id} | GET | — |
| /messages | POST | question, provider, id opcional, file opcional con mime y data en base64, ledgerToken opcional |

## Móvil

La demostración funciona dentro de los proyectos móviles sin conexión. Para iniciar sesión en un teléfono, sirve la API detrás de un proxy HTTPS que conserve Host. Configura JON_AI_ORIGIN con ese origen sin barra final y escríbelo en la pantalla de inicio de sesión de la app. El servidor escucha en 127.0.0.1. SQLite necesita almacenamiento persistente en el equipo que aloje la API.

- Android Studio abre el proyecto con `pnpm android` y `pnpm exec cap open android`.
- En macOS con Xcode ejecuta `pnpm ios` y `pnpm exec cap open ios`. Instalar en un iPhone requiere firma válida para el dispositivo.

## Verificación

Ejecuta `pnpm test` y `pnpm build`. GitHub Actions ejecuta ambas comprobaciones. Las pruebas usan datos ficticios, respuestas simuladas y una base en memoria.

---

[Jonathan Cabrera](https://github.com/Jonathan-stack-eng) · [LinkedIn](https://www.linkedin.com/in/jonathan-cabrera-16b753243/)
