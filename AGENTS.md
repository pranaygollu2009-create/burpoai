<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Threads/messages are stored in Cloud tables scoped by RLS; the client does thread CRUD directly, the chat route verifies the bearer token and saves messages. Why: keeps history per user without extra server functions.
- AI runs fully in the browser via WebLLM (`src/lib/local-ai.ts` LocalChatTransport); no paid AI gateway calls. Why: user requires $0 running cost.
- The client saves messages directly to Cloud tables (RLS-scoped); model list lives in `src/lib/models.ts`. Why: no server chat route exists.
- Voice uses browser SpeechRecognition/speechSynthesis (`src/lib/voice.ts`). Why: free, no server.
- Default "Burpo Instant" model relays through `src/routes/api/free-chat.ts` to a free keyless hosted model (Pollinations); the route checks the sign-in token. Why: no download, $0, and that service blocks direct browser calls.
