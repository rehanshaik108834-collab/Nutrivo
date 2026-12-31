import { useState } from 'react';
import axios from 'axios';
import { API } from '../context/AuthContext';

export default function TextMeal({ mealType, onSaved }) {
  const [description, setDescription] = useState('');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const answers = new FormData(event.currentTarget).getAll('portion').map(p => p.trim().toLowerCase());
    setBusy(true);
    setError('');
    try {
      if (draft) {
        await axios.post(API + '/meals/text/drafts/' + draft.id + '/confirm', { confirmed: true, answers });
        onSaved();
      } else {
        const { data } = await axios.post(API + '/meals/text/drafts', { description, mealType });
        setDraft(data);
      }
    } catch (e) {
      setError(e.response?.data?.message || 'Unable to reach Nutrivo. Please retry.');
    } finally { setBusy(false); }
  }

  return <form onSubmit={submit} className="p-6 mb-6 rounded-3xl bg-white border border-slate-200 space-y-4">
    <h2 className="font-display font-bold text-xl text-slate-800">{draft ? 'Review your ' + mealType : 'Describe your meal'}</h2>
    <p className="text-sm text-slate-500">Text logs record foods and portions only. They are excluded from nutrition totals.</p>
    {!draft ? <textarea aria-label="Meal description" required maxLength={400} value={description}
      onChange={e => setDescription(e.target.value)} disabled={busy} placeholder="Two idlis and some sambar"
      className="w-full p-4 rounded-xl bg-slate-50 border border-slate-200" /> :
      draft.foods.map((f, i) => f.portion ?
        <p key={i} className="font-semibold">{f.portion} {f.name}</p> :
        <label key={i} className="block font-semibold">How much {f.name}?
          <input name="portion" required disabled={busy} maxLength={24} placeholder="1 bowl or 150 g"
            className="block mt-2 w-full p-3 rounded-xl border border-slate-200" />
        </label>)}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex gap-4">
      <button disabled={busy} className="rounded-xl px-5 py-3 font-bold bg-slate-900 text-white">
        {busy ? 'Working…' : draft ? 'Confirm and save' : 'Preview meal'}
      </button>
      {draft && <button type="button" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>Edit description</button>}
    </div>
  </form>;
}
