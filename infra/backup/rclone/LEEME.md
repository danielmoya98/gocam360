Aquí va `rclone.conf` (git lo ignora). Crearlo desde `infra/supabase`:

    docker compose run --rm --entrypoint rclone backup config

Recomendado: un destino (Backblaze B2, Google Drive…) envuelto en un remoto
`crypt`, para que los respaldos salgan cifrados del servidor. Luego poner el
nombre del remoto en `RCLONE_REMOTE` del `.env` (p. ej. `b2cifrado:gocam360`).
