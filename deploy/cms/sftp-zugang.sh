# SFTP zum Webspace (von publish.sh und webspace-test.sh eingebunden): mit Passwort (/cms/webspace.pass, über sshpass)
# oder mit Schlüssel (/cms/webspace_ed25519), Befehle von stdin.
sftp_zum_webspace() {
  OPTS="-o BatchMode=no -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/cms/known_hosts -o ConnectTimeout=20"
  if [ -s /cms/webspace.pass ]; then
    # shellcheck disable=SC2086
    sshpass -f /cms/webspace.pass sftp $OPTS -o PubkeyAuthentication=no -o PreferredAuthentications=password,keyboard-interactive -b - "$WEBSPACE_USER@$WEBSPACE_HOST"
  elif [ -f /cms/webspace_ed25519 ]; then
    # shellcheck disable=SC2086
    sftp $OPTS -o BatchMode=yes -i /cms/webspace_ed25519 -o IdentitiesOnly=yes -b - "$WEBSPACE_USER@$WEBSPACE_HOST"
  else
    echo "Kein Zugang: weder /opt/plotra/cms/webspace.pass noch webspace_ed25519" >&2
    return 3
  fi
}
