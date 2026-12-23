# Conversation navigation and history

## Product behavior

- New chat saves the outgoing conversation before resetting active agent state. A failed archive write leaves the original conversation intact and reports a retryable error.
- Recent chats in the desktop sidebar display a short title and date. On mobile, the history icon opens a keyboard-accessible dialog.
- Opening a saved chat is read-only. Back to current chat (and Current chat in the sidebar) restores the live view and unsent draft, not an old checkout session.
- The live cart, latest order and delivery tracking belong to the user, not the archive. The archive deliberately has no composer, cart controls, or approval buttons.
- An incomplete response may be archived only to the extent captured by the server. Archived messages are plain transcript text, not the original tool traces or old cart snapshots.
- The active agent still has its original bounded context (18 messages). The database keeps up to 20 recent conversations per account, each with up to 80 messages. This is not restoration of an earlier agent context; starting a new chat creates a new active conversation.
- Completed turns are saved server-side, so saved history remains available after page refresh, re-login, or server restart. If a write fails, the current in-memory conversation can retry saving on New chat. A server crash before a successful save can lose the latest unsaved turn.
- Archive requests are authenticated and select by both user ID and conversation ID. No token, confirmation state, or tool payload is separately saved. Free-text messages are persisted; users should not paste passwords, payment details or credentials into chat.

## Apply the migration

Stop the running server before applying the patch. From the project root, use the existing .env.local pointing at your Neon database:

```powershell
npm run seed
npm run typecheck
npm test
npm --prefix frontend run build
npm --prefix frontend test
npm run dev
```

The existing seed script runs an idempotent schema creation and inserts catalogue rows only when IDs are missing. The new table and index do not drop or overwrite accounts, carts, orders or existing catalogue rows. Do not reset the database.

In a second terminal:

```powershell
curl.exe -i http://localhost:3000/health
npm run test:integration
```

## Reviewer smoke test

1. Start a chat with a fresh test account and ask for a meal. Review the conversation and cart.
2. Click New chat; confirm the prior chat appears in Recent chats and the cart remains unchanged.
3. Open the saved chat. Verify the transcript, explicit Back to current chat, and absence of ordering controls.
4. Return to current chat. The new chat and live cart remain intact; any prior checkout requires a fresh preview.
5. Refresh the browser and verify the history remains available. Sign out and sign in as a separate user; the prior account's conversations must not appear.
6. Repeat on mobile using the history icon.

The archive feature does not change MCP tool schemas, explicit approval, or server-side allergen/diet/cart constraints. The final benchmark should be run after this migration and all verification; do not resume a checkpoint from a different code commit.
