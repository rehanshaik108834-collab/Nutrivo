const router = require('express').Router();
const mongoose = require('mongoose');
const Meal = require('../models/Meal');
const auth = require('../middleware/auth');

const Draft = mongoose.model('TextMealDraft', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, required: true },
  foods: [{ _id: false, name: String, portion: String }],
  mealType: String,
  expires: { type: Date, expires: 0 }
}));
const portion = /^(?:[1-9]\d{0,3}(?:\.\d{1,2})?|0\.\d{1,2})(?: (?:small|medium|large))?(?: (?:cups?|bowls?|slices?|pieces?|plates?|g|grams?|ml|tbsp|tsp|glass|glasses|servings?))?$/;
const validPortion = p => typeof p === 'string' && portion.test(p) && parseFloat(p) > 0;
const validFood = f => f && typeof f.name === 'string' && /^[\p{L}][\p{L}\p{M} '-]{0,59}$/u.test(f.name)
  && (f.portion === null || validPortion(f.portion));

router.use(auth, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/drafts', async (req, res) => {
  const { description, mealType } = req.body || {};
  if (typeof description !== 'string' || !description.trim() || description.length > 400 ||
      !['breakfast','lunch','dinner','snack'].includes(mealType))
    return res.status(400).json({ message: 'Enter a meal and choose a meal type.' });
  const { TOKEN_PLUS_URL, TOKEN_PLUS_KEY } = process.env;
  if (!TOKEN_PLUS_URL || !TOKEN_PLUS_KEY) return res.status(503).json({ message: 'Text entry is not configured.' });
  let foods;
  try {
    const url = new URL('/v1/meals/drafts', TOKEN_PLUS_URL);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','gateway'].includes(url.hostname)))
      throw Error('Invalid gateway');
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + TOKEN_PLUS_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: description.trim() })
    });
    if (!response.ok) {
      if ([400,422].includes(response.status)) return res.status(422).json({ message: 'Use simple food names and amounts. Remove private details.' });
      return res.status(response.status === 429 ? 429 : 503).json({ message: 'Text analysis is unavailable. Please try again later.' });
    }
    foods = (await response.json()).foods;
    if (!Array.isArray(foods) || !foods.length || foods.length > 12 || !foods.every(validFood)) throw Error('Invalid draft');
    foods = foods.map(({ name, portion }) => ({ name, portion }));
  } catch {
    return res.status(502).json({ message: 'Could not validate the meal draft.' });
  }
  try {
    const draft = await Draft.create({ user: req.user._id, foods, mealType, expires: new Date(Date.now()+900000) });
    res.status(201).json({ id: draft.id, foods, mealType, expires: draft.expires });
  } catch {
    res.status(503).json({ message: 'Could not store the draft.' });
  }
});

router.post('/drafts/:id/confirm', async (req, res) => {
  const { id } = req.params;
  const { confirmed, answers } = req.body || {};
  if (!/^[a-f\d]{24}$/.test(id) || confirmed !== true || !Array.isArray(answers) ||
      Object.keys(req.body).some(k => !['confirmed','answers'].includes(k)))
    return res.status(400).json({ message: 'Explicit confirmation required.' });
  try {
    const user = req.user._id;
    const draft = await Draft.findOne({ _id: id, user, expires: { $gt: new Date() } }).lean();
    if (!draft) return res.status(404).json({ message: 'Draft missing or expired. Preview your meal again.' });
    const missing = draft.foods.filter(f => !f.portion);
    if (answers.length !== missing.length || !answers.every(validPortion))
      return res.status(422).json({ message: 'Supply each missing amount, e.g. 1 bowl or 150 g.' });
    let index = 0;
    const foods = draft.foods.map(f => ({ name: f.name, portion: f.portion || answers[index++] }));
    // The draft ID is also the meal ID. MongoDB arbitrates concurrent confirmations.
    let meal = new Meal({ _id: draft._id, user, entryType: 'text', foods,
      name: foods.map(f => f.name).join(', '), mealType: draft.mealType,
      description: foods.map(f => f.portion + ' ' + f.name).join(', ') });
    let created = true;
    try { await meal.save(); }
    catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await Meal.findOne({ _id: id, user, entryType: 'text' });
      if (!existing || existing.description !== meal.description) return res.status(409).json({ message: 'Draft already saved with different portions.' });
      meal = existing;
      created = false;
    }
    const day = new Date(meal.dateKey + 'T00:00:00Z');
    const yesterday = new Date(day.getTime() - 86400000);
    await req.user.constructor.updateOne({ _id: user, $or: [{ lastLogDate: null }, { lastLogDate: { $lt: day } }] },
      [{ $set: { lastLogDate: meal.loggedAt, streak: { $cond: [
        { $gte: ['$lastLogDate', yesterday] }, { $add: ['$streak', 1] }, 1
      ] } } }]);
    res.status(created ? 201 : 200).json({ meal });
  } catch {
    res.status(503).json({ message: 'Could not confirm the meal. Retry the same draft.' });
  }
});

module.exports = router;
