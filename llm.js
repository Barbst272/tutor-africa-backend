
import dotenv from 'dotenv';
dotenv.config();

const PROVIDER = (process.env.LLM_PROVIDER || 'openai').toLowerCase();
const MODEL = process.env.LLM_MODEL || 'gpt-4o-mini';

async function postJSON(url, body, headers={}){
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type':'application/json', ...headers },
    body: JSON.stringify(body)
  });
  if(!res.ok){
    const t = await res.text();
    throw new Error(`HTTP ${res.status}: ${t}`);
  }
  return res.json();
}

export async function llmGenerate({ system, user, jsonMode=false }){
  const userContent = typeof user==='string' ? user : JSON.stringify(user);

  if(PROVIDER==='openai'){
    try{
      const { OpenAI } = await import('openai');
      const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
      const resp = await client.chat.completions.create({
        model: MODEL,
        temperature: 0.4,
        messages: [{ role:'system', content: system||'' }, { role:'user', content: userContent }],
        response_format: jsonMode ? { type:'json_object' } : undefined
      });
      return { text: resp.choices?.[0]?.message?.content || '', provider:'openai', model: MODEL };
    }catch(e){
      const data = await postJSON('https://api.openai.com/v1/chat/completions', {
        model: MODEL,
        messages: [{ role:'system', content: system||'' }, { role:'user', content: userContent }],
        temperature: 0.4
      }, { 'Authorization': `Bearer ${process.env.OPENAI_API_KEY}` });
      return { text: data.choices?.[0]?.message?.content || '', provider:'openai', model: MODEL };
    }
  }

  if(PROVIDER==='openrouter'){
    const base = process.env.OPENROUTER_BASE || 'https://openrouter.ai/api/v1';
    const model = process.env.LLM_MODEL || 'openai/gpt-4o-mini';
    const data = await postJSON(`${base}/chat/completions`, {
      model,
      messages: [{ role:'system', content: system||'' }, { role:'user', content: userContent }]
    }, {
      'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'HTTP-Referer': process.env.SITE_URL || 'http://localhost',
      'X-Title': 'Tutor Africa'
    });
    return { text: data.choices?.[0]?.message?.content || '', provider:'openrouter', model };
  }

  if(PROVIDER==='ollama'){
    const base = process.env.OLLAMA_BASE || 'http://localhost:11434';
    const model = process.env.LLM_MODEL || 'llama3.1';
    const data = await postJSON(`${base}/api/chat`, {
      model, stream:false,
      messages: [{ role:'system', content: system||'' }, { role:'user', content: userContent }]
    });
    return { text: data?.message?.content || '', provider:'ollama', model };
  }

  throw new Error('Unsupported LLM_PROVIDER');
}
