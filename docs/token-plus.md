# Preview a text meal

The text feature uses the Token Plus simulators. Photos continue through the existing Gemini Vision route. A text log records confirmed food names and portions. It has no calorie or macro estimate.

## Local setup

1. Start Token Plus with the [local identity stack](https://github.com/rehanshaik108834-collab/Token-Plus#try-browser-sign-in). Sign in as an owner or assigned developer. Select a project with budget available and click **Issue Nutrivo key**. Copy the secret once.
2. In the backend environment set `TOKEN_PLUS_URL=http://127.0.0.1:4210` and `TOKEN_PLUS_KEY` to the issued meal key. Keep this value out of Vite variables, logs and Git. Use a private JWT secret and a development MongoDB database. Keep the existing photo credentials separate.
3. Use Node 22. Run `npm ci` in backend and frontend. For local development set backend `PORT=5000` and `CLIENT_URL=http://localhost:3000`. Start the backend with `npm start` and the frontend with `npm run dev`.
4. Sign in, open Log a Meal, choose breakfast and enter “two idlis and some sambar”. Select **Preview meal**. Verify two idlis and enter “1 bowl” for the sambar. Use **Edit description** for corrections. Only **Confirm and save** adds the meal to the dashboard.

## API behavior

Both endpoints require Nutrivo authentication. POST `/api/meals/text/drafts` with a description and mealType. A draft belongs to the requesting user for 15 minutes. The database expiry index can remove it later. The confirmation endpoint enforces the deadline even if MongoDB has not removed it yet.

POST `/api/meals/text/drafts/{id}/confirm` with `{"confirmed":true,"answers":["1 bowl"]}`. Supply only missing portions in display order. Send an empty array when all portions are known. Use positive numeric amounts such as 2, 0.5 cup or 150 g. Server-stored items determine the meal. The draft and meal use the same MongoDB ID. A repeated confirmation of a saved meal with the same answers returns the existing record. Changed answers conflict.

Use the [cross-repository test instructions](https://github.com/rehanshaik108834-collab/Token-Plus/blob/main/docs/learning/nutrivo.md) with a disposable MongoDB instance. The test replaces Gemini's network call with a fixture. Running the normal photo route manually may contact Gemini.
