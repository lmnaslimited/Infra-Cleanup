# portainer-cleanup

Step 1 implementation for cleaning old stack containers through Portainer.

## Current Flow

1. Connect to Portainer using `PORTAINER_PAT_TOKEN` only.
2. Resolve the Portainer endpoint.
3. If `PORTAINER_ENDPOINT_ID=auto`, select the one active endpoint that responds to `/api/endpoints/{id}/docker/version`.
4. Read active Portainer stacks.
5. List Docker containers through the Portainer Docker gateway.
6. Show only containers that are:
   - `exited` or `dead`
   - attached to a stack/project label
   - part of an active Portainer stack
7. Let the user select which containers to delete.
8. Leave unchecked containers skipped.
9. Write a report in `reports/`.

## Setup

```powershell
cd C:\Users\akash\OneDrive\Documents\pcttainer\portainer-cleanup
npm install
copy .env.example .env
```

Configure `.env`:

```env
PORTAINER_URL=http://localhost:9000
PORTAINER_PAT_TOKEN=your_portainer_pat
PORTAINER_ENDPOINT_ID=auto
PORTAINER_TLS_VERIFY=false
MAX_DELETE_COUNT=50
```

## Commands

Preview without deleting:

```powershell
npm run cleanup:dry
```

Validate Portainer, endpoint selection, and Docker gateway access without deleting:

```powershell
npm run validate
```

Run the interactive delete/skip flow:

```powershell
npm run cleanup
```

Build:

```powershell
npm run build
```
