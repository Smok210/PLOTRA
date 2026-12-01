# Redaktionsdienst der Website: Node 22 mit Git und sshpass (SFTP-Anmeldung per Passwort beim Webspace, IONOS erlaubt keine Schlüssel)
FROM node:22-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends sshpass && rm -rf /var/lib/apt/lists/*
