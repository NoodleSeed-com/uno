# One installation with separate app and Runtime services

An operator should be able to install, test, publish and recover an assistant without a managed account. Keep the app, Runtime, widget, deployment files and tests in one source tree. Use a private network between services and expose only the app through a reverse proxy.

The app owns identity, memberships, published versions, consent records, integration credentials and PostgreSQL. Runtime receives an authorized snapshot for one turn. It returns text and source titles. The visitor never receives an internal service key. The app alone may dispatch a channel reply. Withdrawal and activation checks are repeated across asynchronous boundaries.

A published version is immutable. Activating an older version assigns a fresh activation ID. Saving a changed draft invalidates its private Test. The live assistant remains available until an explicit publication or disable action.

The cost of this split is a separate operator-run authentication and persistence layer. External provider setup, backups, recovery and security updates remain the operator’s responsibility. See the [capability guide](../capabilities.md) for concrete limits.

