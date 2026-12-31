// Run against disposable loopback services only. No live Gemini calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { once } = require('node:events');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Meal = require('../models/Meal');

test('private preview, confirmation race, retention and photo regression', { timeout: 120000 }, async t => {
  const port = Number(process.env.TEST_MONGO_PORT);
  assert.ok(port && process.env.TOKEN_PLUS_KEY);
  process.env.TOKEN_PLUS_URL = 'http://127.0.0.1:4210';
  process.env.JWT_SECRET = crypto.randomUUID();
  process.env.GEMINI_API_KEY = 'test-only';
  let photos = 0;
  t.mock.method(require('@google/generative-ai').GoogleGenerativeAI.prototype, 'getGenerativeModel', () => ({
    generateContent: async parts => {
      photos++;
      assert.ok(parts[1].inlineData.data);
      return { response: { text: () => JSON.stringify({name:'Photo meal',foods:[],totalNutrition:{calories:300},confidence:90}) } };
    }
  }));
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/test_' + crypto.randomBytes(10).toString('hex'));
  t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const app = express();
  app.use(express.json({limit:'2mb'}));
  for (const name of ['auth','meals','analytics','water']) app.use('/api/' + name, require('../routes/' + name));
  app.use(express.static(path.join(__dirname,'../../frontend/dist')));
  app.get('*', (_,res) => res.sendFile(path.join(__dirname,'../../frontend/dist/index.html')));
  const server = app.listen(0,'127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server,'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  async function account(name) {
    const user = await User.create({name,email:name+'@example.test',password:crypto.randomUUID()});
    return jwt.sign({userId:user.id},process.env.JWT_SECRET,{expiresIn:'5m'});
  }
  const token = await account('alice'), other = await account('bob');
  const post = (endpoint,body,who=token) => fetch(url+'/api/meals'+endpoint,{method:'POST',
    headers:{authorization:'Bearer '+who,'content-type':'application/json'},body:JSON.stringify(body)});
  const input = {description:'two idlis and some sambar',mealType:'breakfast'};
  assert.equal((await post('/text/drafts',input,'invalid')).status,401);
  assert.equal((await post('/',{})).status,400);
  const preview = await post('/text/drafts',input);
  assert.equal(preview.status,201);
  const draft = await preview.json();
  assert.deepEqual(draft.foods,[{name:'idlis',portion:'2'},{name:'sambar',portion:null}]);
  assert.equal(await Meal.countDocuments(),0);
  const confirm = '/text/drafts/'+draft.id+'/confirm';
  const body = {confirmed:true,answers:['1 bowl']};
  assert.equal((await post(confirm,body,other)).status,404);
  assert.equal((await post(confirm,{...body,confirmed:false})).status,400);
  assert.equal((await post(confirm,{...body,foods:[]})).status,400);
  assert.equal((await post(confirm,{...body,answers:[]})).status,422);
  assert.equal((await post(confirm,{...body,answers:['0 cups']})).status,422);
  assert.equal(await Meal.countDocuments(),0);
  const results = await Promise.all([post(confirm,body),post(confirm,body)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
  assert.equal((await post(confirm,{...body,answers:['2 bowls']})).status,409);
  const saved = await Meal.findOne();
  assert.equal(saved.entryType,'text');
  assert.equal(saved.description,'2 idlis, 1 bowl sambar');
  assert.equal(saved.imageData,undefined);
  assert.equal((await User.findById(saved.user)).streak,1);
  assert.equal(await Meal.countDocuments(),1);
  const expire = await (await post('/text/drafts',input)).json();
  await mongoose.model('TextMealDraft').updateOne({_id:expire.id},{expires:new Date(0)});
  assert.equal((await post('/text/drafts/'+expire.id+'/confirm',body)).status,404);
  assert.equal(photos,0);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const photo = await post('/',{imageData:png,imageMimeType:'image/png',mealType:'lunch'});
  assert.equal(photo.status,201);
  assert.equal((await photo.json()).meal.imageData,png);
  assert.equal(photos,1);
  if (process.env.TEST_CHROME === '1') {
    const browser = await require('playwright').chromium.launch({channel:'chrome',headless:true});
    try {
      const page = await browser.newPage();
      await page.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.abort());
      await page.addInitScript(value=>localStorage.setItem('nutrivo_token',value),other);
      await page.goto(url+'/log');
      await page.getByLabel('Meal description').fill(input.description);
      await page.getByText('Preview meal',{exact:true}).click();
      await page.getByText('2 idlis',{exact:true}).waitFor();
      await page.getByLabel('How much sambar?').fill('1 cup');
      assert.equal(await Meal.countDocuments(),2);
      await page.getByText('Confirm and save').click();
      await page.getByText('Text log',{exact:true}).waitFor();
      await page.goto(url+'/log');
      await page.locator('input[type=file]').setInputFiles({name:'meal.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
      await page.getByText('Analyze with AI',{exact:true}).click();
      await page.getByText('Meal Logged!',{exact:true}).waitFor();
      assert.equal(photos,2);
      assert.equal(await Meal.countDocuments(),4);
      console.log('Chrome verified text and photo saves');
    } finally { await browser.close(); }
  }
});
