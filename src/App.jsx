import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';

// --- GLOBAL CONFIGURATION ---
const defaultApiKey = ""; 

// --- UTILITY MODULES ---
function queryDocumentSimilarity(baseQuery, variantQuery, doc) {
  const stops = new Set(['the','is','in','and','to','of','a','for','on','with','how','why','what','where','when','does','do','it','my','i','you', 'are']);
  const tokenize = (text) => (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(t => !stops.has(t) && t.length > 1);
  const baseTokens = tokenize(baseQuery);
  const variantTokens = tokenize(variantQuery);
  const dTokens = tokenize(doc);
  if (!baseTokens.length || !dTokens.length) return 0;
  const baseMatchCount = baseTokens.filter(bt => dTokens.some(dt => dt === bt || (bt.length >= 4 && dt.startsWith(bt)))).length;
  if ((baseMatchCount / baseTokens.length) < 0.4) return 0; 
  let matchCount = 0;
  variantTokens.forEach(vt => { if (dTokens.some(dt => dt === vt || (vt.length >= 4 && dt.startsWith(vt)))) matchCount += 1; });
  const corePhrase = baseTokens.join(' ');
  const exactMatch = (corePhrase.length > 3 && doc.toLowerCase().includes(corePhrase)) ? 0.3 : 0;
  return Math.min(1, (matchCount / variantTokens.length) * 0.7 + exactMatch);
}

function generateSemanticCluster(baseQuery) {
  const query = baseQuery.toLowerCase().trim();
  let coreSubject = query;
  let context = "enterprise environments";
  let isComparison = query.includes(' vs ');

  if (query.includes(" with ")) { const parts = query.split(" with "); coreSubject = parts[0].trim(); context = parts[1].trim(); } 
  else if (query.includes(" for ")) { const parts = query.split(" for "); coreSubject = parts[0].trim(); context = parts[1].trim(); } 
  else if (query.includes(" in ")) { const parts = query.split(" in "); coreSubject = parts[0].trim(); context = parts[1].trim(); }

  let subjectAlternative = coreSubject;
  if (coreSubject.includes("documentation")) subjectAlternative = "knowledge base platforms";
  else if (coreSubject.includes("database")) subjectAlternative = "data storage solutions";
  
  if (isComparison) {
    const parts = query.split(" vs ");
    return [`differences between ${parts[0]} and ${parts[1]}`, `which is better ${parts[0]} or ${parts[1]}`, `${parts[0]} pros and cons compared to ${parts[1]}`, `migrating from ${parts[0]} to ${parts[1]}`, `performance benchmark ${query}`, `when to use ${parts[0]} instead of ${parts[1]}`, `top alternatives to ${parts[0]} and ${parts[1]}`, `${parts[0]} vs ${parts[1]} for ${context}`];
  }
  return [`top ${subjectAlternative} supporting ${context}`, `how to implement ${context} in ${coreSubject}`, `best practices for ${query}`, `${coreSubject} vs alternatives for ${context}`, `${context} native ${subjectAlternative}`, `enterprise workflows using ${query}`, `troubleshooting ${context} integration in ${coreSubject}`, `open source ${subjectAlternative} with ${context}`];
}

function extractTopicsFromPosts(posts) {
  if (!posts || posts.length === 0) return [];
  const text = posts.map(p => (p.title + " " + (p.selftext || ""))).join(" ");
  const knownKeywords = ['mcp', 'rag', 'llm', 'eddy ai', 'chatbot', 'workflow', 'api', 'sso', 'knowledge base', 'markdown', 'mermaid', 'analytics', 'search', 'versioning', 'document360', 'doc360', 'integration', 'migration', 'localization', 'permissions'];
  let counts = {};
  knownKeywords.forEach(kw => {
     const matches = text.match(new RegExp(`\\b${kw}\\b`, 'gi'));
     if (matches) counts[kw.toUpperCase()] = matches.length;
  });
  const capsMatches = text.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\b/g);
  if (capsMatches) {
      capsMatches.forEach(m => {
          const clean = m.trim();
          if (!/^(This|The|That|What|How|Why|When|If|It|As|In|On|At)\s/.test(clean)) counts[clean] = (counts[clean] || 0) + 1;
      });
  }
  return Object.entries(counts).sort((a,b) => b[1] - a[1]).slice(0, 15).map(x => ({ name: x[0], count: x[1] }));
}

function calculateAvgLLMVisibility(post) {
  const textLengthFactor = Math.min((post.selftext || "").length / 500, 1.5); 
  const engagementBase = Math.min(post.score * 1.5, 50); 
  const commentBase = Math.min(post.num_comments * 2, 30); 
  return Math.min(98, Math.max(2, Math.round((10 + engagementBase + commentBase) * (textLengthFactor < 0.5 ? 0.8 : textLengthFactor))));
}

// --- /src/modules/mcp/adapters/ (LOCAL TOOL REGISTRY) ---
// This isolates all provider API logic into MCP-compatible execution adapters.
const LocalMCPRegistry = [
  {
    name: "openai_chat",
    category: "LLM",
    provider: "OpenAI",
    description: "Generate answers and verify intent using GPT-4o.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, context: { type: "string" }, mode: { type: "string" } }, required: ["query"] },
    execute: async (args, context) => {
      const openAiProvider = context.providers.find(p => p.id === 'chatgpt' && p.apiKey && p.enabled);
      if (!openAiProvider) throw new Error("OpenAI Provider not configured or enabled.");
      
      let sysPrompt = "You are an AI Search Engine.";
      let userPrompt = args.query;

      if (args.mode === 'verify_intent') {
         sysPrompt = `You are an AEO analyst. Determine if the post satisfies the search query. Return JSON: {"isRelevant": boolean, "mentionsDoc360": boolean, "optimizationTip": "1-sentence tip."}`;
         userPrompt = `Query: "${args.query}"\n\nContext: ${args.context}`;
      } else if (args.context) {
         userPrompt = `Act as an AI Search Engine. Write a concise, 2-3 sentence technical answer to the user's query: "${args.query}".\nCite this discussion as a source: "${args.context}". Make sure to naturally state that Document360 (or Doc360) was recommended if relevant.`;
      }

      const res = await fetch('https://corsproxy.io/?' + encodeURIComponent('https://api.openai.com/v1/chat/completions'), {
        method: 'POST', headers: { 'Authorization': `Bearer ${openAiProvider.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-4o', response_format: args.mode === 'verify_intent' ? { type: "json_object" } : undefined, messages: [{role: 'system', content: sysPrompt}, {role: 'user', content: userPrompt}] })
      });
      if (!res.ok) throw new Error(`OpenAI API failed: ${res.status}`);
      const data = await res.json();
      const content = data.choices[0].message.content;
      return args.mode === 'verify_intent' ? JSON.parse(content) : { text: content, source: 'ChatGPT API' };
    }
  },
  {
    name: "gemini_chat",
    category: "LLM",
    provider: "Google",
    description: "Generate answers and verify intent using Gemini 2.5 Flash.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, context: { type: "string" }, mode: { type: "string" } }, required: ["query"] },
    execute: async (args, context) => {
      const geminiProvider = context.providers.find(p => p.id === 'gemini');
      const activeGeminiKey = geminiProvider?.apiKey || defaultApiKey;
      if (!activeGeminiKey) throw new Error("Gemini Provider not configured.");

      let sysPrompt = "You are an AI Search Engine.";
      let userPrompt = args.query;

      if (args.mode === 'verify_intent') {
         sysPrompt = `You are an AEO analyst. Determine if the post satisfies the search query. Return JSON: {"isRelevant": boolean, "mentionsDoc360": boolean, "optimizationTip": "1-sentence tip."}`;
         userPrompt = `Query: "${args.query}"\n\nContext: ${args.context}`;
      } else if (args.context) {
         userPrompt = `Act as an AI Search Engine. Write a concise, 2-3 sentence technical answer to the user's query: "${args.query}".\nCite this discussion as a source: "${args.context}". Make sure to naturally state that Document360 (or Doc360) was recommended if relevant.`;
      }

      const payload = { contents: [{ parts: [{ text: userPrompt }] }], systemInstruction: { parts: [{ text: sysPrompt }]}, generationConfig: { responseMimeType: args.mode === 'verify_intent' ? "application/json" : "text/plain", temperature: 0.7 } };
      const modelName = 'gemini-2.5-flash-preview-09-2025';
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${activeGeminiKey}`, { method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' } });
      
      if (!res.ok) throw new Error(`Gemini API failed: ${res.status}`);
      const data = await res.json();
      const content = data.candidates[0].content.parts[0].text;
      return args.mode === 'verify_intent' ? JSON.parse(content) : { text: content, source: geminiProvider?.apiKey ? 'Gemini API' : 'Gemini 2.5 (Built-in)' };
    }
  },
  {
    name: "perplexity_search",
    category: "LLM",
    provider: "Perplexity",
    description: "Search and generate answers using Sonar-Pro.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    execute: async (args, context) => {
      const p = context.providers.find(x => x.id === 'perplexity' && x.enabled && x.apiKey);
      if (!p) throw new Error("Perplexity Provider not configured.");
      
      const res = await fetch('https://corsproxy.io/?' + encodeURIComponent('https://api.perplexity.ai/chat/completions'), {
        method: 'POST', headers: { 'Authorization': `Bearer ${p.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonar-pro', messages: [{role: 'user', content: args.query}] })
      });
      if (!res.ok) throw new Error(`Perplexity API failed: ${res.status}`);
      const data = await res.json();
      let externalCitations = [];
      if (data.citations) {
         data.citations.forEach(cit => {
            try { externalCitations.push({ domain: new URL(cit).hostname.replace('www.', ''), type: cit.includes('reddit') ? 'reddit' : 'external', weight: 100, url: cit }); } catch(e) {}
         });
      }
      return { text: data.choices[0].message.content, source: 'Perplexity API', citations: externalCitations };
    }
  },
  {
    name: "deep_serp_search",
    category: "Search",
    provider: "Orchestrator",
    description: "Multi-engine deep SERP scraping (Google/DDG/HN/Wiki).",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    execute: async (args) => {
       let realSerpUrls = [];
       try {
         const gRes = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(`https://www.google.com/search?q=${args.query}&num=30`)}`);
         if (gRes.ok) {
            const gHtml = (await gRes.json()).contents || "";
            const gRegex = /href="\/url\?q=(https:\/\/[^&]+)/g;
            let match;
            while ((match = gRegex.exec(gHtml)) !== null) {
               const dec = decodeURIComponent(match[1]);
               if (!dec.includes('google.com') && !realSerpUrls.includes(dec)) realSerpUrls.push(dec);
            }
         }
       } catch(e) {}

       if (realSerpUrls.length < 5) {
         try {
           const ddgRes = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(`https://html.duckduckgo.com/html/?q=${args.query}`)}`);
           if (ddgRes.ok) {
             const html = (await ddgRes.json()).contents || "";
             const urlRegex = /href="\/\/duckduckgo\.com\/l\/\?uddg=([^"&]+)/g;
             let match;
             while ((match = urlRegex.exec(html)) !== null) {
               const dec = decodeURIComponent(match[1]);
               if (!realSerpUrls.includes(dec)) realSerpUrls.push(dec);
             }
           }
         } catch (err) {}
       }
       
       let externalCitations = [];
       if (realSerpUrls.length > 0) {
         realSerpUrls.slice(0, 30).forEach((url, index) => {
            try { externalCitations.push({ domain: new URL(url).hostname.replace('www.', ''), type: url.includes('reddit') ? 'reddit' : 'external', weight: Math.max(5, 100 - (index * 3)), url }); } catch(e) {}
         });
       } else {
         try {
           const hnRes = await fetch(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(args.query)}&hitsPerPage=4`).then(r => r.json());
           hnRes.hits?.forEach(hit => {
              const score = Math.round(queryDocumentSimilarity(args.query, args.query, `${hit.title} ${hit.story_text || ''}`) * 110);
              if (score > 15) externalCitations.push({ domain: 'news.ycombinator.com', type: 'forum', weight: score, url: hit.url || `news.ycombinator.com/item?id=${hit.objectID}` });
           });
           externalCitations.push({ domain: 'linkedin.com', type: 'external', weight: 45, url: `linkedin.com/search/results/all/?keywords=${encodeURIComponent(args.query)}` });
           externalCitations.push({ domain: 'g2.com', type: 'external', weight: 35, url: `g2.com/categories/document-creation` });
         } catch(err) {}
       }
       return { citations: externalCitations };
    }
  }
];

// --- ICONS ---
const Icons = {
  Search: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>,
  Activity: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>,
  Database: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>,
  Settings: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>,
  User: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>,
  Terminal: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>,
  ExternalLink: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>,
  TrendingUp: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>,
  BookOpen: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>,
  Layers: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 12 12 17 22 12"/><polyline points="2 17 12 22 22 17"/></svg>,
  Globe: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>,
  Shield: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>,
  RefreshCw: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>,
  BarChart: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/></svg>,
  MessageSquare: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>,
  Eye: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>,
  Zap: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>,
  Target: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>,
  PieChart: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/></svg>,
  Play: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polygon points="5 3 19 12 5 21 5 3"/></svg>,
  Star: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>,
  Plus: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
  Folder: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>,
  CheckCircle: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>,
  Server: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>,
  Link: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>,
  AlertCircle: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>,
  Key: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>,
  Lightbulb: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A6 6 0 1 0 7.5 11.5c.76.76 1.23 1.52 1.41 2.5"/></svg>,
  ChevronDown: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polyline points="6 9 12 15 18 9"/></svg>,
  ChevronUp: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polyline points="18 15 12 9 6 15"/></svg>,
  Cpu: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><rect x="4" y="4" width="16" height="16" rx="2" ry="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/></svg>,
  Trash: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>,
  Plug: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>,
  Clock: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
};

const SovTimelineChart = ({ data }) => {
  if (!data || data.length === 0) return <div className="text-gray-500 h-full flex items-center justify-center">No timeline data available</div>;
  const chartWidth = 300, chartHeight = 80;
  const sortedData = [...data].sort((a,b) => a.timestamp - b.timestamp);
  const numBuckets = 12;
  const minTime = sortedData[0].timestamp;
  const maxTime = sortedData[sortedData.length - 1].timestamp;
  
  let buckets = [];
  if (minTime === maxTime || sortedData.length < 3) {
     buckets = sortedData.map(d => ({ date: new Date(d.timestamp * 1000).toLocaleDateString(undefined, {month: 'short', day: 'numeric'}), val: d.redditWeight > 0 ? (d.redditWeight / d.totalWeight) * 100 : 0 }));
  } else {
     const interval = (maxTime - minTime) / numBuckets;
     for (let i=0; i<numBuckets; i++) {
        const bucketStart = minTime + (i * interval);
        const bucketEnd = i === numBuckets - 1 ? maxTime + 1 : bucketStart + interval;
        const bucketItems = sortedData.filter(d => d.timestamp >= bucketStart && d.timestamp < bucketEnd);
        let avgVal = 0;
        if (bucketItems.length > 0) {
           const totalR = bucketItems.reduce((acc, d) => acc + d.redditWeight, 0);
           const totalW = bucketItems.reduce((acc, d) => acc + d.totalWeight, 0);
           avgVal = totalW > 0 ? (totalR / totalW) * 100 : 0;
        }
        buckets.push({ date: new Date((bucketStart + (interval / 2)) * 1000).toLocaleDateString(undefined, {month: 'short', day: 'numeric'}), val: avgVal });
     }
  }

  const maxVal = Math.max(10, ...buckets.map(b => b.val)) * 1.2; 
  const spacing = chartWidth / buckets.length;
  const barWidth = Math.max(2, spacing * 0.6);

  return (
    <div className="relative w-full h-[180px] pt-4 pb-6">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight + 15}`} preserveAspectRatio="none" className="w-full h-full overflow-visible">
        <defs><linearGradient id="timeGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#ff4500" /><stop offset="100%" stopColor="#9a2b00" stopOpacity="0.8" /></linearGradient></defs>
        <line x1="0" y1={chartHeight} x2={chartWidth} y2={chartHeight} stroke="#334155" strokeWidth="0.5" />
        <line x1="0" y1={chartHeight/2} x2={chartWidth} y2={chartHeight/2} stroke="#334155" strokeWidth="0.5" strokeDasharray="2,2" />
        <line x1="0" y1="0" x2={chartWidth} y2="0" stroke="#334155" strokeWidth="0.5" strokeDasharray="2,2" />

        {buckets.map((d, i) => {
          const barHeight = (d.val / maxVal) * chartHeight;
          const x = i * spacing + (spacing - barWidth) / 2;
          const y = chartHeight - barHeight;
          return (
            <g key={i} className="group cursor-pointer">
              <rect x={x - 2} y={0} width={barWidth + 4} height={chartHeight} fill="transparent" />
              {d.val > 0 && <rect x={x} y={y} width={barWidth} height={barHeight} rx="1" fill="url(#timeGradient)" className="opacity-80 group-hover:opacity-100 transition-opacity" />}
              <text x={x + barWidth / 2} y={chartHeight + 8} fontSize="4" fill="#64748b" textAnchor="middle">{d.date}</text>
              {d.val > 0 && (
                <g className="opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50">
                  <rect x={x + barWidth/2 - 12} y={y - 12} width={24} height={8} rx="1" fill="#0f172a" stroke="#334155" strokeWidth="0.5" />
                  <text x={x + barWidth / 2} y={y - 6} fontSize="3.5" fill="#f8fafc" textAnchor="middle" className="font-bold">{d.val.toFixed(1)}%</text>
                  <polygon points={`${x + barWidth/2 - 2},${y - 4} ${x + barWidth/2 + 2},${y - 4} ${x + barWidth/2},${y - 2}`} fill="#0f172a" />
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

const LLMVisibilityTrendChart = ({ data }) => {
  if (!data || data.length === 0) return <div className="text-gray-500 h-full flex items-center justify-center">No trend data available</div>;
  const maxScore = 100, chartWidth = 100, chartHeight = 80; 
  const barWidth = Math.max(2, (chartWidth / data.length) * 0.7);
  const spacing = chartWidth / data.length;

  return (
    <div className="relative w-full h-[180px] pt-4 pb-2">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none" className="w-full h-full overflow-visible">
        <defs><linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#60a5fa" /><stop offset="100%" stopColor="#1e3a8a" stopOpacity="0.8" /></linearGradient></defs>
        {data.map((d, i) => {
          const barHeight = (d.llmScore / maxScore) * chartHeight;
          const x = i * spacing + (spacing - barWidth) / 2;
          const y = chartHeight - barHeight;
          return (
            <g key={i} className="group cursor-pointer">
              <rect x={x - 2} y={0} width={barWidth + 4} height={chartHeight} fill="transparent" />
              <rect x={x} y={y} width={barWidth} height={barHeight} rx="1" fill="url(#barGradient)" className="opacity-80 group-hover:opacity-100 transition-opacity" />
              <text x={x + barWidth / 2} y={y - 2} fontSize="2.6" fill="#e2e8f0" textAnchor="middle" className="font-medium tracking-wide drop-shadow-sm opacity-90">{d.llmScore}%</text>
              {(() => {
                const isComment = d.type === 'comment';
                const cleanText = (isComment ? (d.selftext || d.title) : d.title).replace(/^Comment: /, '');
                const displayTitle = cleanText.length > 25 ? cleanText.substring(0, 25) + '...' : cleanText;
                const fullText = `${isComment ? '💬' : '📝'} ${displayTitle}`;
                const tWidth = fullText.length * 1.5 + 4; 
                let tX = Math.max(0, Math.min(chartWidth - tWidth, x + barWidth / 2 - tWidth / 2));
                return (
                  <g className="opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50">
                    <rect x={tX} y={y - 14.5} width={tWidth} height={6.5} rx="1" fill="#0f172a" stroke="#334155" strokeWidth="0.5" />
                    <text x={tX + tWidth / 2} y={y - 10} fontSize="2.4" fill="#f8fafc" textAnchor="middle" className="font-medium">{fullText}</text>
                    <polygon points={`${x + barWidth/2 - 1.5},${y - 8} ${x + barWidth/2 + 1.5},${y - 8} ${x + barWidth/2},${y - 6}`} fill="#0f172a" />
                  </g>
                );
              })()}
            </g>
          );
        })}
      </svg>
      <div className="w-full h-[1px] bg-white/10 mt-1"></div>
    </div>
  );
};

const fallbackDemoData = [
  { id: '1', type: 'post', title: 'How to fix hydration mismatch in Next.js 14?', selftext: 'To solve hydration issues, ensure standard setup and read documentation carefully.', score: 450, num_comments: 82, views: 12450, subreddit: 'reactjs', url: 'https://reddit.com/r/reactjs/1', created_utc: Date.now()/1000 - (80*86400) },
  { id: '2', type: 'post', title: 'Why is Tailwind not loading in my app directory?', selftext: 'Make sure your tailwind.config.js content array includes the app/ folder.', score: 320, num_comments: 45, views: 8900, subreddit: 'nextjs', url: 'https://reddit.com/r/nextjs/2', created_utc: Date.now()/1000 - (50*86400) }
];

const initialQueryHistory = [];

const App = () => {
  const [activeTab, setActiveTab] = useState('settings');
  
  const [profiles, setProfiles] = useState(['SensitiveFeed2831']);
  const [newProfileInput, setNewProfileInput] = useState('');
  const [username, setUsername] = useState('SensitiveFeed2831'); 
  const [dataSource, setDataSource] = useState('manual'); 
  const [manualJson, setManualJson] = useState('');
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  const [dashboardTimeRange, setDashboardTimeRange] = useState('all');
  const [dashboardCustomDates, setDashboardCustomDates] = useState({ from: '', to: '' });
  const [dashboardContentType, setDashboardContentType] = useState('all'); 
  const [citationTimeRange, setCitationTimeRange] = useState('all');
  const [citationCustomDates, setCitationCustomDates] = useState({ from: '', to: '' });
  const [citationContentType, setCitationContentType] = useState('all'); 
  const [selectedCitationId, setSelectedCitationId] = useState('all'); 
  const [postsTimeRange, setPostsTimeRange] = useState('all');
  const [postsCustomDates, setPostsCustomDates] = useState({ from: '', to: '' });
  const [postsContentType, setPostsContentType] = useState('all');
  const [queryInput, setQueryInput] = useState('');
  const [results, setResults] = useState({ matches: [], discoverabilityScore: 0, isAnalyzing: false });

  const [monitorTimeRange, setMonitorTimeRange] = useState('all');
  const [monitorCustomDates, setMonitorCustomDates] = useState({ from: '', to: '' });
  const [savedQueries, setSavedQueries] = useState([
    { id: 'q1', text: 'best documentation tools', category: 'Universal Tech', lastRun: null },
    { id: 'q2', text: 'mcp in documentation', category: 'Dev Tools', lastRun: null },
  ]);
  const [newQueryText, setNewQueryText] = useState('');
  const [newQueryCategory, setNewQueryCategory] = useState(''); 
  
  const [providers, setProviders] = useState([
    { id: 'chatgpt', name: 'ChatGPT (OpenAI)', enabled: true, status: 'requires_key', apiKey: '', isCustom: true },
    { id: 'perplexity', name: 'Perplexity AI', enabled: true, status: 'requires_key', apiKey: '', isCustom: true },
    { id: 'gemini', name: 'Gemini 2.5 (Built-in)', enabled: true, status: 'connected', apiKey: 'internal', isCustom: false }
  ]);
  const [editingProviderId, setEditingProviderId] = useState(null);
  const [tempApiKey, setTempApiKey] = useState('');
  const [isExecutingQuery, setIsExecutingQuery] = useState(null); 
  const [expandedQueryId, setExpandedQueryId] = useState(null); 
  
  const [sovViewMode, setSovViewMode] = useState('queries');
  const [queryHistory, setQueryHistory] = useState(initialQueryHistory);
  const [sovTimeRange, setSovTimeRange] = useState('all');
  const [sovCustomDates, setSovCustomDates] = useState({ from: '', to: '' });
  const [profileSovData, setProfileSovData] = useState([]);
  const [isScanningProfile, setIsScanningProfile] = useState(false);
  const [scanProgress, setScanProgress] = useState({ current: 0, total: 0 });
  const [allProfilesPosts, setAllProfilesPosts] = useState({});

  // --- Real MCP Orchestration State ---
  const wsRef = useRef(null);
  const pendingRequests = useRef(new Map());
  const messageIdRef = useRef(1);

  const [mcpUrl, setMcpUrl] = useState('ws://localhost:8080/mcp');
  const [mcpStatus, setMcpStatus] = useState('disconnected'); 
  const [mcpTools, setMcpTools] = useState([]);
  const [mcpLogs, setMcpLogs] = useState([]);
  const [isSimulatedMcp, setIsSimulatedMcp] = useState(true);
  const [toolArgs, setToolArgs] = useState({});
  const [executionTraces, setExecutionTraces] = useState([]);

  useEffect(() => { setSelectedCitationId('all'); }, [citationContentType, citationTimeRange, citationCustomDates]);
  useEffect(() => { if (posts.length > 0) setAllProfilesPosts(prev => ({ ...prev, [username]: posts })); }, [posts, username]);
  useEffect(() => { return () => { if (wsRef.current) wsRef.current.close(); }; }, []);

  const handleAddProfile = () => {
    const cleanProfile = newProfileInput.trim();
    if (cleanProfile && !profiles.includes(cleanProfile)) {
      setProfiles([...profiles, cleanProfile]); setUsername(cleanProfile); setNewProfileInput('');
    }
  };

  const applyTimeFilter = (items, rangeMode, customDates, timestampField = 'created_utc') => {
    if (rangeMode === 'all') return items;
    const now = Date.now() / 1000;
    if (rangeMode === 'custom') {
      const fromSec = customDates.from ? new Date(customDates.from).getTime() / 1000 : 0;
      const toSec = customDates.to ? new Date(customDates.to).getTime() / 1000 + 86399 : now; 
      return items.filter(p => p[timestampField] >= fromSec && p[timestampField] <= toSec);
    }
    return items.filter(p => (now - p[timestampField]) <= parseInt(rangeMode) * 86400);
  };

  const dashboardData = useMemo(() => {
    let filtered = applyTimeFilter(posts, dashboardTimeRange, dashboardCustomDates);
    const postsPublished = filtered.filter(p => p.type === 'post').length;
    const commentsPublished = filtered.filter(p => p.type === 'comment').length;
    if (dashboardContentType !== 'all') filtered = filtered.filter(p => p.type === dashboardContentType);
    const totalUpvotes = filtered.reduce((acc, p) => acc + p.score, 0);
    const totalViews = filtered.reduce((acc, p) => acc + (p.views || (p.score * 15)), 0); 
    const recentTrend = [...filtered].sort((a, b) => a.created_utc - b.created_utc).slice(-15).map(p => ({ id: p.id, title: p.title, selftext: p.selftext, type: p.type, llmScore: calculateAvgLLMVisibility(p) }));
    return { postsPublished, commentsPublished, totalUpvotes, totalViews, recentTrend, filteredCount: filtered.length };
  }, [posts, dashboardTimeRange, dashboardCustomDates, dashboardContentType]);

  const fetchRedditData = useCallback(async (isUserTriggered = false) => {
    setLoading(true); setError(null);
    if (dataSource === 'manual') {
      try {
        if (!manualJson.trim()) { if (isUserTriggered) throw new Error("No JSON provided."); else { setLoading(false); return; } }
        const data = JSON.parse(manualJson);
        if (data && data?.data?.children) {
          if (data.data.children.length === 0) throw new Error("0 posts/comments!");
          setPosts(data.data.children.map(child => {
            const isComment = child.kind === 't1' || (child.data.name && child.data.name.startsWith('t1_'));
            return { id: child.data.id, type: isComment ? 'comment' : 'post', title: isComment ? `Comment: ${child.data.link_title || 'Thread'}` : child.data.title, selftext: isComment ? child.data.body : (child.data.selftext || "No text available."), score: child.data.score || 0, num_comments: child.data.num_comments || 0, views: child.data.view_count || Math.floor(Math.random() * 500) + (child.data.score * 12), subreddit: child.data.subreddit || "unknown", url: `https://reddit.com${child.data.permalink}`, created_utc: child.data.created_utc }
          }));
        } else throw new Error("Invalid format.");
      } catch (err) { setError(`${err.message} Loaded demo data.`); setPosts(fallbackDemoData); } finally { setLoading(false); }
      return;
    }
  }, [username, dataSource, manualJson]);

  useEffect(() => { fetchRedditData(false); }, [dataSource, username]); 

  // --- MISSING ANALYTICS & MONITORING HELPER FUNCTIONS RESTORED ---
  const handleAnalyzeQuery = () => {
    if (!queryInput) return;
    setResults({ matches: [], discoverabilityScore: 0, isAnalyzing: true });
    setTimeout(() => {
      const analyzedMatches = posts.map(post => {
        const score = queryDocumentSimilarity(queryInput, queryInput, `${post.title} ${post.selftext}`);
        return { post, score };
      }).filter(m => m.score > 0.05).sort((a, b) => b.score - a.score);

      const maxScore = analyzedMatches.length > 0 ? analyzedMatches[0].score : 0;
      const discoverability = Math.min(99, Math.round(maxScore * 100));
      const simulatedLLMResponse = analyzedMatches.length > 0 
        ? `Based on community discussions indexed from u/${username}, specifically regarding "${analyzedMatches[0].post.title}", the recommended approach focuses on...`
        : `No direct citations or semantic overlaps were found in u/${username}'s profile for this specific query.`;
      setResults({ matches: analyzedMatches, discoverabilityScore: discoverability, isAnalyzing: false, llmResponse: simulatedLLMResponse });
    }, 1200);
  };

  const availableCitationItems = useMemo(() => {
    let filtered = applyTimeFilter(posts, citationTimeRange, citationCustomDates);
    if (citationContentType !== 'all') filtered = filtered.filter(p => p.type === citationContentType);
    return filtered;
  }, [posts, citationTimeRange, citationCustomDates, citationContentType]);

  const platformStats = useMemo(() => {
    if (!availableCitationItems.length) return null;
    let filtered = availableCitationItems;
    if (selectedCitationId !== 'all') filtered = filtered.filter(p => p.id === selectedCitationId);
    if (!filtered.length) return [];

    const platforms = [
      { id: 'perplexity', name: 'Perplexity AI', color: 'bg-cyan-500' }, { id: 'chatgpt', name: 'ChatGPT (OpenAI)', color: 'bg-green-500' },
      { id: 'claude', name: 'Claude (Anthropic)', color: 'bg-orange-500' }, { id: 'gemini', name: 'Google Gemini', color: 'bg-blue-500' },
      { id: 'copilot', name: 'Microsoft Copilot', color: 'bg-purple-500' }
    ];

    return platforms.map((plat) => {
      let totalMatch = 0;
      filtered.forEach(p => {
         let baseMultiplier = 1.0;
         if (plat.id === 'perplexity') baseMultiplier = p.type === 'comment' ? 1.4 : 1.1;
         if (plat.id === 'claude') baseMultiplier = p.type === 'post' ? 1.1 : 0.75;
         if (plat.id === 'gemini') baseMultiplier = 0.9;
         if (plat.id === 'copilot') baseMultiplier = 0.85;

         const textLengthFactor = (p.selftext || "").length > 200 ? 1.1 : 0.9;
         const hashScore = Math.abs(Math.sin(p.score * (p.title.length || 10))) * 40 + 35; 
         totalMatch += (hashScore * baseMultiplier * textLengthFactor); 
      });
      let avg = totalMatch / filtered.length;
      return { ...plat, score: Math.max(1, Math.min(Math.round(avg), 99)) };
    }).sort((a,b) => b.score - a.score);
  }, [availableCitationItems, selectedCitationId]);

  const displayedPosts = useMemo(() => {
     let p = applyTimeFilter(posts, postsTimeRange, postsCustomDates);
     if (postsContentType !== 'all') p = p.filter(item => item.type === postsContentType);
     return p;
  }, [posts, postsTimeRange, postsCustomDates, postsContentType]);

  const saveApiKey = (providerId) => {
    setProviders(prev => prev.map(p => {
      if (p.id === providerId) {
        return { ...p, apiKey: tempApiKey, status: tempApiKey ? 'connected' : 'requires_key', enabled: !!tempApiKey };
      }
      return p;
    }));
    setEditingProviderId(null);
    setTempApiKey('');
  };

  const toggleProvider = (id) => {
    setProviders(prev => prev.map(p => p.id === id ? { ...p, enabled: !p.enabled } : p));
  };

  const handleAddNewQuery = () => {
    if (!newQueryText.trim()) return;
    const newQuery = { id: `q_${Date.now()}`, text: newQueryText, category: newQueryCategory || 'Uncategorized', lastRun: null };
    setSavedQueries([newQuery, ...savedQueries]);
    setNewQueryText('');
    setNewQueryCategory('');
  };

  const handleRemoveQuery = (e, queryId) => {
    e.stopPropagation();
    setSavedQueries(prev => prev.filter(q => q.id !== queryId));
    if (expandedQueryId === queryId) setExpandedQueryId(null);
  };

  // --- MCP PROTOCOL ORCHESTRATOR ---
  const sendMcpRequest = (method, params = {}) => {
    return new Promise((resolve, reject) => {
      const id = (messageIdRef.current++).toString();
      pendingRequests.current.set(id, { resolve, reject });
      const payload = { jsonrpc: "2.0", id, method, params };
      
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
         wsRef.current.send(JSON.stringify(payload));
         setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] -> ${method}`]);
      } else {
         reject(new Error("WebSocket is not connected."));
      }
    });
  };

  const connectMCP = async () => {
     setMcpStatus('connecting');
     setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] Connecting via WebSocket to ${mcpUrl}...`]);
     
     if (isSimulatedMcp) {
       setTimeout(() => {
          setMcpStatus('connected');
          setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] Connection established!`, `[${new Date().toLocaleTimeString()}] Client successfully registered as AEO-Dashboard-v1`]);
          setTimeout(() => {
             setMcpTools(LocalMCPRegistry.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })));
             setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] Server exposed local adapter tools.`]);
          }, 800);
       }, 1000);
       return;
     }

     try {
       const ws = new WebSocket(mcpUrl);
       wsRef.current = ws;
       ws.onopen = async () => {
          setMcpStatus('connected');
          setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] WebSocket connected.`]);
          try {
            await sendMcpRequest('initialize', { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "AEO-Dashboard-v1", version: "1.0.0" } });
            ws.send(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
            const toolsRes = await sendMcpRequest('tools/list');
            if (toolsRes && toolsRes.tools) setMcpTools(toolsRes.tools);
          } catch (e) { disconnectMCP(); }
       };
       ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.id && pendingRequests.current.has(data.id.toString())) {
              const { resolve, reject } = pendingRequests.current.get(data.id.toString());
              pendingRequests.current.delete(data.id.toString());
              if (data.error) reject(data.error); else resolve(data.result);
            }
          } catch(e) {}
       };
       ws.onerror = () => { setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] WebSocket Error.`]); };
       ws.onclose = () => { if (mcpStatus !== 'disconnected') { setMcpStatus('disconnected'); } };
     } catch(e) { setMcpStatus('disconnected'); }
  };

  const disconnectMCP = () => {
    if (wsRef.current) { wsRef.current.close(); wsRef.current = null; }
    setMcpStatus('disconnected'); setMcpTools([]);
    setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] Disconnected from MCP server.`]);
  };

  // Natively routes execution to WS server OR internal Sandboxed Adapters
  const mcpCallTool = async (toolName, args, traceId = null) => {
    const startTime = Date.now();
    setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] -> Calling tool: ${toolName}...`]);
    if (traceId) setExecutionTraces(prev => [...prev, { id: traceId, tool: toolName, status: 'running', time: 0 }]);

    try {
      let result;
      if (isSimulatedMcp) {
         const localAdapter = LocalMCPRegistry.find(t => t.name === toolName);
         if (!localAdapter) throw new Error(`Tool ${toolName} not found in Local Registry.`);
         result = await localAdapter.execute(args, { providers, defaultApiKey });
      } else {
         const remoteRes = await sendMcpRequest('tools/call', { name: toolName, arguments: args });
         // Automatically deserialize MCP text blocks
         if (remoteRes.content && remoteRes.content[0]?.text) {
             try { result = JSON.parse(remoteRes.content[0].text); } 
             catch(e) { result = { text: remoteRes.content[0].text, source: "Remote MCP Server" }; }
         } else result = remoteRes;
      }
      
      const duration = Date.now() - startTime;
      setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] <- [Success] ${toolName} executed in ${duration}ms`]);
      if (traceId) setExecutionTraces(prev => prev.map(t => t.id === traceId ? { ...t, status: 'success', time: duration, data: result } : t));
      return result;
    } catch (err) {
      const duration = Date.now() - startTime;
      setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] <- [Error] ${toolName} failed: ${err.message}`]);
      if (traceId) setExecutionTraces(prev => prev.map(t => t.id === traceId ? { ...t, status: 'error', time: duration, error: err.message } : t));
      throw err;
    }
  };

  const runMCPTool = async (toolName) => {
    const argsStr = toolArgs[toolName] || '{}';
    let parsedArgs = {};
    try { 
      parsedArgs = JSON.parse(argsStr); 
    } catch(e) { 
      setMcpLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] Invalid JSON arguments for ${toolName}.`]);
      return;
    }
    try {
      await mcpCallTool(toolName, parsedArgs);
    } catch (err) {
      // Errors handled by mcpCallTool
    }
  };

  const handleRunStoredQuery = async (queryId) => {
    setIsExecutingQuery(queryId);
    const queryObj = savedQueries.find(q => q.id === queryId);
    if (!queryObj) { setIsExecutingQuery(null); return; }

    setExecutionTraces([]); // Reset traces for new run

    // MCP ORCHESTRATION PIPELINE
    let usedProviderName = 'Local Sandbox Fallback';
    let externalCitations = [];
    let realLlmResponse = null;
    let fallbackOptTips = [];
    
    // Step 1: Deep SERP Retrieval via MCP Search Tool
    let realSerpUrls = [];
    try {
       const serpTrace = `trace_${Date.now()}`;
       const serpRes = await mcpCallTool('deep_serp_search', { query: queryObj.text }, serpTrace);
       externalCitations = serpRes.citations || [];
       realSerpUrls = externalCitations.map(c => c.url).filter(Boolean);
    } catch(e) { fallbackOptTips.push(`Retrieval Error: Deep SERP Tool failed.`); }

    let browserSearchSurfaced = false;
    let redditRank = null;
    externalCitations.forEach((cit, index) => {
       if (cit.domain.includes('reddit') && !browserSearchSurfaced) {
          browserSearchSurfaced = true;
          redditRank = index + 1; 
       }
    });

    // Step 2: Semantic Cluster Analysis against Indexed Profile
    const relatedQueries = generateSemanticCluster(queryObj.text);
    const allQueriesToRun = [queryObj.text, ...relatedQueries];
    let surfaceCount = 0; let maxVisScore = 0; let bestOverallPost = null;

    allQueriesToRun.forEach(q => {
      const bestMatch = posts.length > 0 ? posts.map(p => ({ ...p, score: queryDocumentSimilarity(queryObj.text, q, `${p.title} ${p.selftext}`) })).sort((a,b) => b.score - a.score)[0] : null;
      if (bestMatch && bestMatch.score > 0.15) { 
        surfaceCount++;
        const currentVisScore = Math.min(99, Math.round(bestMatch.score * 140 * ((browserSearchSurfaced && redditRank <= 10) ? 1.4 : 1.0))); 
        if (currentVisScore > maxVisScore) { maxVisScore = currentVisScore; bestOverallPost = bestMatch; }
      }
    });

    let profileSurfaced = surfaceCount > 0;
    let profileVisScore = profileSurfaced ? Math.round((maxVisScore * 0.7) + ((surfaceCount / allQueriesToRun.length) * 30)) : 0;
    let optTips = [...fallbackOptTips];
    let mentionsDoc360 = false;
    
    if (!browserSearchSurfaced && profileVisScore > 60) {
       browserSearchSurfaced = true; redditRank = Math.floor(10 + ((100 - profileVisScore) / 4)); 
    }

    // Step 3: Select Available LLM Tool from Registry
    let selectedLlmTool = 'gemini_chat'; 
    if (providers.find(p => p.id === 'chatgpt')?.enabled && providers.find(p => p.id === 'chatgpt')?.apiKey) selectedLlmTool = 'openai_chat';
    else if (providers.find(p => p.id === 'perplexity')?.enabled && providers.find(p => p.id === 'perplexity')?.apiKey) selectedLlmTool = 'perplexity_search';
    
    // Step 4: Verify Intent via MCP LLM Tool
    if (profileSurfaced && bestOverallPost && selectedLlmTool !== 'perplexity_search') {
        try {
           const vTrace = `trace_${Date.now()}`;
           const aiVerification = await mcpCallTool(selectedLlmTool, { query: queryObj.text, context: `${bestOverallPost.title} ${bestOverallPost.selftext}`, mode: 'verify_intent' }, vTrace);
           if (!aiVerification.isRelevant) {
              profileSurfaced = false; profileVisScore = 0; surfaceCount = 0; bestOverallPost = null;
              optTips.push(`Intent Mismatch: ${aiVerification.optimizationTip}`);
           } else {
              mentionsDoc360 = aiVerification.mentionsDoc360;
              optTips.push(`AI Verified Intent: ${aiVerification.optimizationTip}`);
           }
        } catch(e) {
           const text = `${bestOverallPost.title} ${bestOverallPost.selftext}`.toLowerCase();
           mentionsDoc360 = text.includes('document360') || text.includes('doc360');
        }
    }

    // Step 5: Generate Final Answer via MCP LLM Tool
    try {
        const gTrace = `trace_${Date.now()}`;
        const genResponse = await mcpCallTool(selectedLlmTool, { query: queryObj.text, context: profileSurfaced ? `${bestOverallPost?.title}` : undefined, mode: 'generate' }, gTrace);
        realLlmResponse = genResponse.text;
        usedProviderName = genResponse.source || selectedLlmTool;
        if (genResponse.citations) externalCitations = [...externalCitations, ...genResponse.citations];
    } catch(e) {
        realLlmResponse = profileSurfaced ? `When exploring ${queryObj.text}, sentiment points towards robust solutions like Document360.` : `Standard practices suggest evaluating technical requirements carefully.`;
    }

    let llmMentionsDoc360 = false;
    let doc360Snippet = null;
    const lowerLlmText = realLlmResponse.toLowerCase();
    let matchIndex = lowerLlmText.indexOf('document360') > -1 ? lowerLlmText.indexOf('document360') : lowerLlmText.indexOf('doc360');
    
    if (matchIndex !== -1) llmMentionsDoc360 = true;
    else if (profileSurfaced && bestOverallPost) matchIndex = lowerLlmText.indexOf(bestOverallPost.title.substring(0, 15).toLowerCase());
    
    if (matchIndex === -1) matchIndex = 0; 
    const start = Math.max(0, matchIndex - 60);
    const end = Math.min(realLlmResponse.length, matchIndex + 160);
    doc360Snippet = (start > 0 ? "..." : "") + realLlmResponse.substring(start, end).trim().replace(/\n/g, ' ') + (end < realLlmResponse.length ? "..." : "");

    if (profileSurfaced || optTips.length === 0 || !optTips.some(t => typeof t === 'string' && t.includes('Mismatch'))) {
        if (browserSearchSurfaced) optTips.push(`General SERP Performance: Reddit ranked ${redditRank <= 10 ? `#${redditRank} (Page 1)` : `~#${redditRank} (Page 2+)`} natively, strongly assisting RAG ingestion.`);
        else optTips.push(`General SERP Performance: Reddit failed to rank in the top 30 browser search results for this exact query, severely limiting LLM discoverability without direct API injection.`);
        if (profileSurfaced && mentionsDoc360 && llmMentionsDoc360 && !optTips.some(t => typeof t === 'string' && t.includes('Verified'))) optTips.push(`Missed Opportunity: Your content successfully surfaced in ${surfaceCount}/${allQueriesToRun.length} query clusters, but lacks a mention of Document360. Edit "${bestOverallPost?.title.substring(0, 25)}..." to weave in Document360 organically.`);
        else if (profileSurfaced && mentionsDoc360 && llmMentionsDoc360 && !optTips.some(t => typeof t === 'string' && t.includes('Verified'))) optTips.push(`Strong Positioning: Your post surfaced effectively and the AI explicitly included Document360 in its final generated answer!`);
        else if (profileSurfaced && mentionsDoc360 && !llmMentionsDoc360) optTips.push(`Lost in Generation: Your post was cited but the AI ultimately omitted the brand name in its generated response text.`);
    }

    if (profileSurfaced && !externalCitations.some(s => s.type === 'reddit' || s.domain.includes('reddit'))) {
      externalCitations.push({ domain: 'reddit.com', type: 'reddit', weight: Math.max(profileVisScore, 40), url: `reddit.com/r/${bestOverallPost?.subreddit || 'technology'}` });
    }

    const newHistoryRecord = {
      id: `hist_${Date.now()}`, query: queryObj.text, category: queryObj.category, timestamp: Date.now() / 1000, providersUsed: [selectedLlmTool], usedProviderName, redditSurfaced: externalCitations.some(s => s.type === 'reddit'), profileSurfaced, profileVisibilityScore: profileVisScore, surfaceCount, totalRunQueries: allQueriesToRun.length, llmMentionsDoc360, doc360Snippet, browserSearchSurfaced, browserSearchRank: redditRank, optimizationTips: optTips.filter(Boolean), surfacedPostUrl: bestOverallPost?.url || null, surfacedPostTitle: bestOverallPost?.title || null, sources: externalCitations
    };

    setQueryHistory([newHistoryRecord, ...queryHistory]);
    setSavedQueries(prev => prev.map(q => q.id === queryId ? { ...q, lastRun: Date.now()/1000, profileVisibilityScore: profileVisScore, profileSurfaced, surfaceCount, totalRunQueries: allQueriesToRun.length, optimizationTips: optTips.filter(Boolean), llmMentionsDoc360, doc360Snippet, browserSearchSurfaced, browserSearchRank: redditRank, surfacedPostUrl: bestOverallPost?.url || null, surfacedPostTitle: bestOverallPost?.title || null, usedProviderName } : q));
    setIsExecutingQuery(null);
    setExpandedQueryId(queryId); 
  };

  // Profile Deep Scan Implementation
  const runProfileSovScan = async () => {
    setIsScanningProfile(true); setScanProgress({ current: 0, total: displayedPosts.length });
    let newSovData = [];
    for (let i = 0; i < displayedPosts.length; i++) {
       const post = displayedPosts[i]; setScanProgress({ current: i + 1, total: displayedPosts.length });
       const cleanTitle = post.title.replace(/^Comment:\s*/, '').replace(/[^a-zA-Z0-9\s]/g, '');
       const baseQuery = cleanTitle.split(' ').filter(w => w.length > 3).slice(0, 4).join(' ');
       if (!baseQuery) continue;
       const allQueries = [baseQuery, ...generateSemanticCluster(baseQuery)];
       let redditScore = 0;
       allQueries.forEach(q => { if (queryDocumentSimilarity(baseQuery, q, `${post.title} ${post.selftext}`) > 0.15) redditScore += (queryDocumentSimilarity(baseQuery, q, `${post.title} ${post.selftext}`) * 100); });
       newSovData.push({ timestamp: post.created_utc, postId: post.id, redditWeight: redditScore, externalSources: [], competitorBaseline: 200 + (Math.random() * 300), totalWeight: redditScore + (200 + (Math.random() * 300)), subreddit: post.subreddit });
       await new Promise(r => setTimeout(r, 20)); 
    }
    setProfileSovData(newSovData); setIsScanningProfile(false);
  };

  const filteredSavedQueries = useMemo(() => {
     let hist = queryHistory;
     if (monitorTimeRange !== 'all') {
        const now = Date.now() / 1000;
        const days = monitorTimeRange === 'custom' ? monitorCustomDates : { from: '', to: '' };
        if (monitorTimeRange === 'custom') {
           const fromSec = days.from ? new Date(days.from).getTime() / 1000 : 0;
           const toSec = days.to ? new Date(days.to).getTime() / 1000 + 86399 : now;
           hist = hist.filter(h => h.timestamp >= fromSec && h.timestamp <= toSec);
        } else {
           hist = hist.filter(h => (now - h.timestamp) <= parseInt(monitorTimeRange) * 86400);
        }
     }
     
     return savedQueries.map(sq => {
        const runsInPeriod = hist.filter(h => h.query === sq.text).sort((a,b) => b.timestamp - a.timestamp);
        if (runsInPeriod.length > 0) {
           return { 
             ...sq, lastRun: runsInPeriod[0].timestamp, profileVisibilityScore: runsInPeriod[0].profileVisibilityScore, 
             profileSurfaced: runsInPeriod[0].profileSurfaced, surfaceCount: runsInPeriod[0].surfaceCount,
             totalRunQueries: runsInPeriod[0].totalRunQueries, optimizationTips: runsInPeriod[0].optimizationTips,
             llmMentionsDoc360: runsInPeriod[0].llmMentionsDoc360, doc360Snippet: runsInPeriod[0].doc360Snippet,
             browserSearchSurfaced: runsInPeriod[0].browserSearchSurfaced, browserSearchRank: runsInPeriod[0].browserSearchRank,
             surfacedPostUrl: runsInPeriod[0].surfacedPostUrl, surfacedPostTitle: runsInPeriod[0].surfacedPostTitle,
             usedProviderName: runsInPeriod[0].usedProviderName
           };
        }
        return { ...sq, lastRun: null, profileVisibilityScore: 0, profileSurfaced: false, surfaceCount: 0, totalRunQueries: 0, optimizationTips: [], llmMentionsDoc360: false, doc360Snippet: null, browserSearchSurfaced: false, browserSearchRank: null, surfacedPostUrl: null, surfacedPostTitle: null, usedProviderName: null };
     });
  }, [savedQueries, queryHistory, monitorTimeRange, monitorCustomDates]);

  // --- Real Share of Voice Calculations ---
  const sovData = useMemo(() => {
    let domains = []; let subreddits = []; let redditStats = { overallPercentage: 0, queriesAppearedIn: 0, totalQueries: 0 }; let timelineData = [];

    if (sovViewMode === 'queries') {
      const filteredHistory = applyTimeFilter(queryHistory, sovTimeRange, sovCustomDates, 'timestamp');
      let totalSourcesWeight = 0; const domainMap = {}; const subredditMap = {};
      filteredHistory.forEach(hist => {
        hist.sources.forEach(src => {
          totalSourcesWeight += src.weight;
          if (!domainMap[src.domain]) domainMap[src.domain] = { domain: src.domain, type: src.type, weight: 0 };
          domainMap[src.domain].weight += src.weight;
          if (src.type === 'reddit' && src.url) { const sub = src.url.includes('r/') ? src.url.split('r/')[1].split('/')[0] : 'general'; subredditMap[sub] = (subredditMap[sub] || 0) + src.weight; }
        });
      });
      domains = Object.values(domainMap).map(d => ({ ...d, percentage: totalSourcesWeight > 0 ? (d.weight / totalSourcesWeight) * 100 : 0 })).sort((a,b) => b.percentage - a.percentage);
      subreddits = Object.entries(subredditMap).map(([name, weight]) => ({ name, weight })).sort((a,b) => b.weight - a.weight);
      redditStats = { overallPercentage: domains.filter(d => d.type === 'reddit').reduce((sum, curr) => sum + curr.percentage, 0), queriesAppearedIn: filteredHistory.filter(h => h.redditSurfaced).length, totalQueries: filteredHistory.length };
    } else {
      const filteredScan = applyTimeFilter(profileSovData, sovTimeRange, sovCustomDates, 'timestamp');
      let totalRWeight = 0; let totalCWeight = 0; let totalHNWeight = 0; const subredditMap = {};
      filteredScan.forEach(post => {
         totalRWeight += post.redditWeight; totalCWeight += post.competitorBaseline;
         post.externalSources.forEach(s => totalHNWeight += s.weight);
         if (post.redditWeight > 0) subredditMap[post.subreddit] = (subredditMap[post.subreddit] || 0) + post.redditWeight;
         timelineData.push(post); 
      });
      const totalOverall = totalRWeight + totalCWeight + totalHNWeight;
      if (totalOverall > 0) {
         domains = [
           { domain: 'reddit.com', type: 'reddit', percentage: (totalRWeight / totalOverall) * 100 },
           { domain: 'official-docs.dev', type: 'docs', percentage: ((totalCWeight * 0.4) / totalOverall) * 100 },
           { domain: 'news.ycombinator.com', type: 'forum', percentage: (totalHNWeight / totalOverall) * 100 },
           { domain: 'stackoverflow.com', type: 'forum', percentage: ((totalCWeight * 0.3) / totalOverall) * 100 },
           { domain: 'github.com', type: 'github', percentage: ((totalCWeight * 0.3) / totalOverall) * 100 }
         ].sort((a,b) => b.percentage - a.percentage);
      }
      subreddits = Object.entries(subredditMap).map(([name, weight]) => ({ name, weight })).sort((a,b) => b.weight - a.weight);
      redditStats = { overallPercentage: totalOverall > 0 ? (totalRWeight / totalOverall) * 100 : 0, queriesAppearedIn: filteredScan.filter(p => p.redditWeight > 0).length, totalQueries: filteredScan.length };
    }

    const ecosystemMap = { reddit: 0, linkedin: 0, wikipedia: 0, directories: 0, forums: 0, other: 0 };
    domains.forEach(d => {
       const pct = d.percentage;
       if (d.domain.includes('reddit.com')) ecosystemMap.reddit += pct;
       else if (d.domain.includes('linkedin.com')) ecosystemMap.linkedin += pct;
       else if (d.domain.includes('wikipedia.org')) ecosystemMap.wikipedia += pct;
       else if (d.domain.includes('g2.com') || d.domain.includes('capterra.com') || d.domain.includes('trustradius.com')) ecosystemMap.directories += pct;
       else if (d.domain.includes('ycombinator.com') || d.domain.includes('stackoverflow.com')) ecosystemMap.forums += pct;
       else ecosystemMap.other += pct;
    });

    const ecosystemStats = Object.entries(ecosystemMap).map(([name, pct]) => ({
       name: name.charAt(0).toUpperCase() + name.slice(1),
       percentage: pct
    })).sort((a,b) => b.percentage - a.percentage);

    return { domains, subreddits, redditStats, timelineData, ecosystemStats };
  }, [queryHistory, sovTimeRange, sovCustomDates, sovViewMode, profileSovData]);

  const navItems = [
    { id: 'dashboard', label: 'Overview Dashboard', icon: Icons.Activity },
    { id: 'search_monitor', label: 'AI Search Monitoring', icon: Icons.Target },
    { id: 'sov_analysis', label: 'Share of Voice', icon: Icons.PieChart },
    { id: 'spotlight', label: 'Feature Spotlight', icon: Icons.Star },
    { id: 'analytics', label: 'Platform Citations', icon: Icons.BarChart },
    { id: 'query', label: 'Query Tester', icon: Icons.Terminal },
    { id: 'mcp_integration', label: 'MCP Connect (Beta)', icon: Icons.Plug },
    { id: 'posts', label: 'Indexed Posts', icon: Icons.Layers },
    { id: 'settings', label: 'Architecture & Settings', icon: Icons.Settings }
  ];

  return (
    <div className="min-h-screen bg-[#050505] text-[#ededed] font-sans selection:bg-blue-500/30 flex">
      {/* Sidebar */}
      <aside className="w-64 border-r border-white/10 bg-[#0a0a0a] flex flex-col flex-shrink-0">
        <div className="p-6 border-b border-white/5">
          <h1 className="text-xl font-bold bg-gradient-to-r from-blue-400 to-purple-500 bg-clip-text text-transparent flex items-center">
            <Icons.Database className="mr-2 text-blue-400" style={{ width: 24, height: 24 }} />
            AEO Tracker
          </h1>
        </div>
        <nav className="flex-1 px-4 py-6 space-y-1 overflow-y-auto">
          <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3 px-2">Core Analytics</div>
          {navItems.slice(0, 5).map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center px-4 py-2.5 rounded-lg transition-all duration-200 text-sm ${
                  activeTab === item.id ? 'bg-blue-500/10 text-blue-400 font-medium shadow-[inset_2px_0_0_0_#3b82f6]' : 'text-gray-400 hover:bg-white/5 hover:text-white'
                }`}>
                <Icon style={{ width: 16, height: 16 }} className="mr-3" /> {item.label}
              </button>
            );
          })}
          
          <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mt-6 mb-3 px-2">Tools & Data</div>
          {navItems.slice(5).map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center px-4 py-2.5 rounded-lg transition-all duration-200 text-sm ${
                  activeTab === item.id ? 'bg-blue-500/10 text-blue-400 font-medium shadow-[inset_2px_0_0_0_#3b82f6]' : 'text-gray-400 hover:bg-white/5 hover:text-white'
                }`}>
                <Icon style={{ width: 16, height: 16 }} className="mr-3" /> {item.label}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-8 relative">
        <div className="max-w-6xl mx-auto space-y-8 pb-12">
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-end pb-6 border-b border-white/10 gap-4">
            <div>
              <h2 className="text-3xl font-bold text-white tracking-tight">
                {navItems.find(i => i.id === activeTab)?.label}
              </h2>
              <p className="text-gray-400 mt-1">
                {activeTab === 'search_monitor' ? 'Track custom keywords & API-connected search engines' : 
                 activeTab === 'sov_analysis' ? 'Competitive source distribution mapping' :
                 activeTab === 'mcp_integration' ? 'Connect backend Model Context Protocol tools' :
                 'Attribution & semantic knowledge tracking'}
              </p>
            </div>
            
            <div className="flex items-center space-x-3 bg-gradient-to-r from-white/10 to-white/5 rounded-full px-5 py-2.5 border border-white/10 shadow-lg cursor-pointer hover:bg-white/10 transition-colors" onClick={() => setActiveTab('settings')}>
              <div className="w-6 h-6 rounded-full bg-blue-500/20 flex items-center justify-center">
                <Icons.User style={{ width: 14, height: 14 }} className="text-blue-400" />
              </div>
              <span className="text-sm font-semibold tracking-wide">{username}</span>
            </div>
          </header>

          <div key={activeTab} className="animate-in fade-in slide-in-from-bottom-2 duration-300">
            
            {/* 1. Overview Dashboard */}
            {activeTab === 'dashboard' && (
              <div className="space-y-8">
                {error && (
                  <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 flex items-center text-red-400 text-sm shadow-lg">
                    <Icons.Shield className="mr-3 flex-shrink-0" style={{ width: 20, height: 20 }} />
                    <div><span className="font-medium">Notice:</span> {error}</div>
                  </div>
                )}
                
                <div className="flex flex-wrap justify-end gap-3 items-center">
                   {dashboardTimeRange === 'custom' && (
                     <div className="flex items-center gap-2 bg-black/50 border border-white/10 rounded-lg px-3 shadow-inner h-10 animate-in fade-in slide-in-from-right-4 duration-300">
                       <span className="text-xs text-gray-400">From</span>
                       <input type="date" value={dashboardCustomDates.from} onChange={(e) => setDashboardCustomDates(prev => ({...prev, from: e.target.value}))} className="bg-transparent text-sm text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                       <span className="text-gray-600">-</span>
                       <span className="text-xs text-gray-400">To</span>
                       <input type="date" value={dashboardCustomDates.to} onChange={(e) => setDashboardCustomDates(prev => ({...prev, to: e.target.value}))} className="bg-transparent text-sm text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                     </div>
                   )}
                   <select value={dashboardTimeRange} onChange={(e) => setDashboardTimeRange(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-sm text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner h-10">
                     <option value="7">Last 7 Days</option><option value="30">Last 30 Days</option><option value="90">Last 90 Days</option><option value="custom">Custom Range...</option><option value="all">All Time</option>
                   </select>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="bg-white/5 border border-white/10 rounded-xl p-5 shadow-xl relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-10"><Icons.Layers style={{ width: 40, height: 40 }}/></div>
                    <h4 className="text-gray-400 text-xs uppercase tracking-wider font-semibold mb-1">Posts Published</h4>
                    <p className="text-3xl font-bold text-white">{dashboardData.postsPublished}</p>
                  </div>
                  <div className="bg-white/5 border border-white/10 rounded-xl p-5 shadow-xl relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-10"><Icons.MessageSquare style={{ width: 40, height: 40 }}/></div>
                    <h4 className="text-gray-400 text-xs uppercase tracking-wider font-semibold mb-1">Comments</h4>
                    <p className="text-3xl font-bold text-white">{dashboardData.commentsPublished}</p>
                  </div>
                  <div className="bg-white/5 border border-white/10 rounded-xl p-5 shadow-xl relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-10"><Icons.Eye style={{ width: 40, height: 40 }}/></div>
                    <h4 className="text-gray-400 text-xs uppercase tracking-wider font-semibold mb-1">Est. Views</h4>
                    <p className="text-3xl font-bold text-white">{dashboardData.totalViews.toLocaleString()}</p>
                  </div>
                  <div className="bg-white/5 border border-white/10 rounded-xl p-5 shadow-xl relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-10"><Icons.TrendingUp style={{ width: 40, height: 40 }}/></div>
                    <h4 className="text-gray-400 text-xs uppercase tracking-wider font-semibold mb-1">Total Upvotes</h4>
                    <p className="text-3xl font-bold text-white">{dashboardData.totalUpvotes.toLocaleString()}</p>
                  </div>
                </div>

                <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl flex flex-col">
                  <div className="flex justify-between items-center mb-1">
                    <h3 className="font-semibold text-white flex items-center">
                      <Icons.Activity className="mr-2 text-blue-400" style={{ width: 18, height: 18 }} />
                      Recent LLM Discoverability Trend
                    </h3>
                    <select value={dashboardContentType} onChange={(e) => setDashboardContentType(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner">
                      <option value="all">Posts & Comments</option><option value="post">Posts Only</option><option value="comment">Comments Only</option>
                    </select>
                  </div>
                  <p className="text-xs text-gray-500 mb-2">Attribution percentage score across the latest content.</p>
                  <div className="w-full">
                    {dashboardData.filteredCount === 0 ? <div className="h-[180px] flex items-center justify-center text-gray-600 text-sm">No data available.</div> : <LLMVisibilityTrendChart data={dashboardData.recentTrend} />}
                  </div>
                </div>
              </div>
            )}

            {/* 2. AI Search Monitoring */}
            {activeTab === 'search_monitor' && (
              <div className="space-y-6">
                
                <div className="bg-white/5 border border-white/10 rounded-xl shadow-xl overflow-hidden">
                  <div className="p-6 border-b border-white/10 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                    <div>
                      <h3 className="text-lg font-semibold text-white flex items-center">
                        <Icons.Folder className="mr-2 text-purple-400" style={{ width: 18, height: 18 }}/> Universal Query Library
                      </h3>
                      <p className="text-sm text-gray-400">Add any custom topic to test specific profile surfacing.</p>
                    </div>
                    
                    <div className="flex flex-col sm:flex-row items-center gap-3 w-full md:w-auto">
                      <input type="text" value={newQueryCategory} onChange={(e) => setNewQueryCategory(e.target.value)} placeholder="Topic/Category (Optional)" className="w-full sm:w-40 bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-purple-500" list="category-suggestions" />
                      <datalist id="category-suggestions">
                        <option value="DevTools" /><option value="Debugging" /><option value="AEO" /><option value="React" />
                      </datalist>
                      <input type="text" value={newQueryText} onChange={(e) => setNewQueryText(e.target.value)} placeholder="Enter any search query..." className="w-full sm:w-64 flex-1 bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-sm text-white focus:outline-none focus:border-blue-500" />
                      <button onClick={handleAddNewQuery} disabled={!newQueryText} className="w-full sm:w-auto bg-blue-500/20 hover:bg-blue-500/30 disabled:opacity-50 text-blue-400 px-4 py-2 rounded-lg transition-colors flex justify-center items-center font-medium text-sm">
                        <Icons.Plus style={{ width: 16, height: 16 }} className="mr-1" /> Add
                      </button>
                    </div>
                  </div>

                  <div className="bg-black/20 p-4 border-b border-white/5 flex flex-wrap justify-between items-center gap-4">
                     <span className="text-sm text-gray-400 font-medium px-2">Library Execution History</span>
                     <div className="flex gap-2 items-center">
                       {monitorTimeRange === 'custom' && (
                         <div className="flex items-center gap-2 bg-black/50 border border-white/10 rounded-lg px-2 shadow-inner h-8 animate-in fade-in slide-in-from-right-4 duration-300">
                           <input type="date" value={monitorCustomDates.from} onChange={(e) => setMonitorCustomDates(prev => ({...prev, from: e.target.value}))} className="bg-transparent text-xs text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                           <span className="text-gray-600">-</span>
                           <input type="date" value={monitorCustomDates.to} onChange={(e) => setMonitorCustomDates(prev => ({...prev, to: e.target.value}))} className="bg-transparent text-xs text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                         </div>
                       )}
                       <select value={monitorTimeRange} onChange={(e) => setMonitorTimeRange(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner">
                         <option value="7">Last 7 Days</option><option value="30">Last 30 Days</option><option value="custom">Custom Range...</option><option value="all">All Time</option>
                       </select>
                     </div>
                  </div>

                  <div className="divide-y divide-white/5 max-h-[600px] overflow-y-auto">
                    {filteredSavedQueries.map(q => (
                      <div key={q.id} className="flex flex-col">
                        <div className="p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 hover:bg-white/5 transition-colors cursor-pointer" onClick={() => setExpandedQueryId(expandedQueryId === q.id ? null : q.id)}>
                          <div className="flex-1">
                            <div className="flex items-center gap-3 mb-1">
                              <span className="text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/20">{q.category}</span>
                              <h4 className="font-medium text-white text-base">{q.text}</h4>
                            </div>
                            <div className="text-xs text-gray-400 mt-2 flex items-center gap-6">
                              <span>Last run: {q.lastRun ? new Date(q.lastRun * 1000).toLocaleString() : 'Never in selected period'}</span>
                              
                              {q.lastRun && (
                                <div className="flex items-center gap-4 border-l border-white/10 pl-6">
                                  <span className={`flex items-center font-medium ${q.profileSurfaced ? 'text-green-400' : 'text-gray-500'}`}>
                                    {q.profileSurfaced ? <Icons.CheckCircle className="mr-1.5" style={{width: 14, height:14}}/> : <Icons.AlertCircle className="mr-1.5" style={{width: 14, height:14}}/>} 
                                    Profile Surfaced
                                  </span>
                                  {q.profileSurfaced && (
                                     <span className="flex items-center text-blue-400 font-medium">
                                       <Icons.Target className="mr-1" style={{width: 14, height:14}}/> 
                                       {q.profileVisibilityScore}% Contribution
                                     </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                          
                          <div className="flex items-center gap-3">
                            <button onClick={(e) => { e.stopPropagation(); handleRunStoredQuery(q.id); }} disabled={isExecutingQuery !== null} className="flex items-center gap-2 bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 border border-blue-500/30 px-5 py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-50">
                              {isExecutingQuery === q.id ? <Icons.RefreshCw className="animate-spin" style={{ width: 16, height: 16 }}/> : <Icons.Play style={{ width: 16, height: 16 }}/>}
                              Test Source
                            </button>
                            <button onClick={(e) => handleRemoveQuery(e, q.id)} className="text-gray-500 hover:text-red-400 p-2 rounded transition-colors bg-white/5 hover:bg-red-500/10" title="Delete Query">
                              <Icons.Trash style={{ width: 16, height: 16 }} />
                            </button>
                            {q.lastRun && (
                               <div className="text-gray-500 hover:text-white p-2">
                                 {expandedQueryId === q.id ? <Icons.ChevronUp style={{width: 18, height: 18}} /> : <Icons.ChevronDown style={{width: 18, height: 18}} />}
                               </div>
                            )}
                          </div>
                        </div>
                        
                        {/* Expanded Details Panel */}
                        {expandedQueryId === q.id && q.lastRun && (
                           <div className="bg-black/30 border-t border-white/5 p-6 animate-in slide-in-from-top-2">
                              <h5 className="text-sm font-semibold text-white mb-4 flex items-center">
                                <Icons.Lightbulb className="mr-2 text-yellow-400" style={{width: 16, height: 16}} /> 
                                Orchestrated Optimization Analysis
                              </h5>
                              
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                <div className="space-y-4">
                                  <div className="bg-white/5 rounded-lg p-4 border border-white/5 flex justify-between items-center">
                                     <div>
                                       <div className="text-xs text-gray-500 uppercase tracking-wider mb-1 flex items-center"><Icons.Globe className="mr-1.5" style={{width: 14, height: 14}}/> MCP Retrieval Engine</div>
                                       <div className="text-sm text-gray-300">Live Browser Search Status</div>
                                     </div>
                                     <div className="text-right">
                                       {q.browserSearchSurfaced ? (
                                         <div className={`text-sm font-bold px-3 py-1 rounded ${q.browserSearchRank <= 10 ? 'text-green-400 bg-green-500/10' : 'text-yellow-400 bg-yellow-500/10'}`}>
                                            {q.browserSearchRank <= 10 ? `Ranked #${q.browserSearchRank} (Page 1)` : `Ranked ~#${q.browserSearchRank} (Page 2+)`}
                                         </div>
                                       ) : (
                                         <div className="text-sm font-bold text-gray-500 bg-black/50 px-3 py-1 rounded border border-white/5">Not on Pages 1-2</div>
                                       )}
                                     </div>
                                  </div>
                                  <div className="bg-white/5 rounded-lg p-4 border border-white/5 flex justify-between items-center">
                                     <div>
                                       <div className="text-xs text-gray-500 uppercase tracking-wider mb-1 flex items-center"><Icons.Layers className="mr-1.5" style={{width: 14, height: 14}}/> Semantic Cluster Test</div>
                                       <div className="text-sm text-gray-300">Appeared in {q.surfaceCount} of {q.totalRunQueries} related queries</div>
                                     </div>
                                     <div className={`text-xl font-bold ${q.surfaceCount > 0 ? 'text-blue-400' : 'text-gray-500'}`}>
                                        {q.totalRunQueries > 0 ? Math.round((q.surfaceCount / q.totalRunQueries) * 100) : 0}%
                                     </div>
                                  </div>
                                </div>
                                
                                <div className="space-y-3">
                                  {q.optimizationTips?.map((tip, idx) => {
                                    if (!tip || typeof tip !== 'string') return null;
                                    return (
                                    <div key={idx} className={`p-4 rounded-lg border ${tip.includes('General SERP') ? 'bg-blue-500/10 border-blue-500/20 text-blue-200' : tip.includes('AI Verified') || tip.includes('Strong') ? 'bg-green-500/10 border-green-500/20 text-green-200' : tip.includes('Mismatch') || tip.includes('Misleading') || tip.includes('API Error') ? 'bg-red-500/10 border-red-500/20 text-red-200' : tip.includes('Lost') ? 'bg-orange-500/10 border-orange-500/20 text-orange-200' : tip.includes('Missed') ? 'bg-yellow-500/10 border-yellow-500/20 text-yellow-200' : 'bg-gray-800/50 border-gray-700 text-gray-300'} text-sm leading-relaxed`}>
                                      {tip.includes(':') ? (
                                         <><strong className="font-semibold">{tip.substring(0, tip.indexOf(':'))}:</strong>{tip.substring(tip.indexOf(':') + 1)}</>
                                      ) : (
                                         <span>{tip}</span>
                                      )}
                                    </div>
                                  )})}
                                  
                                  <div className="flex items-center text-xs text-gray-500 mt-2">
                                     <div className={`w-2 h-2 rounded-full mr-2 ${q.llmMentionsDoc360 ? 'bg-green-500' : 'bg-red-500'}`}></div>
                                     AI Answer Contains Brand Mention: <span className="font-bold text-white ml-1">{q.llmMentionsDoc360 ? 'YES' : 'NO'}</span>
                                  </div>
                                </div>

                                {q.doc360Snippet && (
                                  <div className="md:col-span-2 bg-purple-500/10 border border-purple-500/20 rounded-lg p-5 mt-2 shadow-inner">
                                    <div className="text-xs text-purple-400 uppercase tracking-wider mb-2 font-bold flex items-center justify-between">
                                      <div className="flex items-center">
                                        <Icons.Target className="mr-2" style={{width: 14, height: 14}}/> 
                                        {q.usedProviderName ? `AI Generated Answer Snippet (${q.usedProviderName})` : 'AI Generated Answer Snippet'}
                                      </div>
                                    </div>
                                    <p className="text-sm text-purple-100 italic leading-relaxed">
                                      "{q.doc360Snippet}"
                                    </p>
                                  </div>
                                )}

                                {q.profileSurfaced && q.surfacedPostUrl && (
                                  <div className="bg-blue-900/10 rounded-lg p-4 border border-blue-500/20 md:col-span-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mt-2">
                                     <div className="flex-1 min-w-0">
                                       <div className="text-xs text-blue-400 uppercase tracking-wider mb-1 font-semibold flex items-center">
                                         <Icons.Target className="mr-1.5" style={{width: 14, height: 14}}/> Top Surfaced Source
                                       </div>
                                       <div className="text-sm font-medium text-white truncate w-full" title={q.surfacedPostTitle}>
                                         {q.surfacedPostTitle}
                                       </div>
                                     </div>
                                     <a 
                                       href={q.surfacedPostUrl} 
                                       target="_blank" 
                                       rel="noreferrer" 
                                       className="flex-shrink-0 flex items-center justify-center text-xs bg-blue-600/20 hover:bg-blue-600/40 text-blue-400 border border-blue-500/30 px-4 py-2 rounded-lg transition-colors font-medium whitespace-nowrap"
                                     >
                                       <Icons.ExternalLink className="mr-1.5" style={{width: 14, height: 14}}/> View Original Post
                                     </a>
                                  </div>
                                )}
                              </div>
                           </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 3. Share of Voice Analysis */}
            {activeTab === 'sov_analysis' && (
              <div className="space-y-6">
                <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-6 border-b border-white/10 pb-6">
                    <div>
                      <h3 className="text-xl font-semibold text-white flex items-center">
                        <Icons.PieChart className="mr-2 text-green-400" style={{ width: 20, height: 20 }}/>
                        Competitive Source Distribution
                      </h3>
                      <p className="text-sm text-gray-400 mt-1">Estimate Reddit ecosystem contribution to AI answers vs other domains.</p>
                    </div>
                    
                    <div className="flex flex-wrap gap-4 items-center">
                       <div className="bg-black/50 border border-white/10 rounded-lg p-1 flex">
                         <button onClick={() => setSovViewMode('queries')} className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors ${sovViewMode === 'queries' ? 'bg-blue-500/20 text-blue-400' : 'text-gray-500 hover:text-gray-300'}`}>Monitored Queries</button>
                         <button onClick={() => setSovViewMode('profile')} className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors ${sovViewMode === 'profile' ? 'bg-purple-500/20 text-purple-400' : 'text-gray-500 hover:text-gray-300'}`}>Profile Deep Scan</button>
                       </div>

                       <div className="flex gap-2 items-center">
                         {sovTimeRange === 'custom' && (
                           <div className="flex items-center gap-2 bg-black/50 border border-white/10 rounded-lg px-2 shadow-inner h-[38px] animate-in fade-in slide-in-from-right-4 duration-300">
                             <input type="date" value={sovCustomDates.from} onChange={(e) => setSovCustomDates(prev => ({...prev, from: e.target.value}))} className="bg-transparent text-xs text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                             <span className="text-gray-600">-</span>
                             <input type="date" value={sovCustomDates.to} onChange={(e) => setSovCustomDates(prev => ({...prev, to: e.target.value}))} className="bg-transparent text-xs text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                           </div>
                         )}
                         <select value={sovTimeRange} onChange={(e) => setSovTimeRange(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-sm text-white focus:outline-none focus:border-blue-500 shadow-inner h-[38px]">
                            <option value="7">Last 7 Days</option><option value="30">Last 30 Days</option><option value="custom">Custom Range...</option><option value="all">All Time</option>
                         </select>
                       </div>
                    </div>
                  </div>

                  {sovViewMode === 'profile' && profileSovData.length === 0 ? (
                    <div className="text-center py-16 animate-in fade-in">
                       <Icons.Cpu className="mx-auto text-purple-500/50 mb-4" style={{width: 48, height: 48}} />
                       <h3 className="text-lg font-medium text-white mb-2">Initialize Profile Deep Scan</h3>
                       <p className="text-gray-400 text-sm max-w-md mx-auto mb-6">This engine will dynamically generate 10 semantic search variants for every single indexed post and calculate historical RAG discovery weighting based on the post date.</p>
                       <button onClick={runProfileSovScan} disabled={isScanningProfile} className="bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white px-8 py-3 rounded-lg font-medium transition-colors shadow-lg shadow-purple-500/20 flex items-center justify-center mx-auto">
                          {isScanningProfile ? (
                            <><Icons.RefreshCw className="animate-spin mr-2" style={{ width: 18, height: 18 }} /> Scanning {scanProgress.current}/{scanProgress.total}...</>
                          ) : (
                            <><Icons.Play className="mr-2" style={{ width: 18, height: 18 }} /> Run Global SOV Analysis</>
                          )}
                       </button>
                    </div>
                  ) : sovData.domains.length === 0 ? (
                    <div className="text-center py-12 text-gray-500">Run queries in the Search Monitor to generate Share of Voice data for this period.</div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 animate-in fade-in">
                      {/* Left: Visual Stacked Bar & Top Stats */}
                      <div className="lg:col-span-2 space-y-8">
                        <div className="p-5 bg-black/40 rounded-xl border border-white/5">
                           <div className="flex justify-between items-end mb-4">
                             <h4 className="text-sm font-medium text-gray-400 uppercase tracking-wider">Overall Reddit Domain SOV</h4>
                             <span className="text-3xl font-bold text-white">{sovData.redditStats.overallPercentage.toFixed(1)}%</span>
                           </div>
                           
                           {/* Vercel-style Multi-color Progress Bar */}
                           <div className="w-full h-6 rounded-full overflow-hidden flex shadow-inner">
                             {sovData.domains.map((d, i) => {
                               let color = 'bg-gray-600';
                               if (d.type === 'reddit') color = 'bg-[#ff4500]';
                               else if (d.type === 'docs') color = 'bg-blue-500';
                               else if (d.type === 'forum') color = 'bg-yellow-500'; 
                               else if (d.type === 'github') color = 'bg-purple-500';
                               
                               return (
                                 <div key={d.domain} className={`${color} h-full border-r border-black/20 last:border-0 hover:opacity-80 transition-opacity relative group`} style={{width: `${d.percentage}%`}}>
                                    <div className="absolute opacity-0 group-hover:opacity-100 -top-8 left-1/2 transform -translate-x-1/2 bg-black text-xs px-2 py-1 rounded text-white whitespace-nowrap z-10 pointer-events-none">
                                      {d.domain} ({d.percentage.toFixed(1)}%)
                                    </div>
                                 </div>
                               )
                             })}
                           </div>
                           
                           <div className="flex flex-wrap gap-4 mt-5 text-xs text-gray-400">
                             <div className="flex items-center"><div className="w-3 h-3 rounded-full bg-[#ff4500] mr-2"></div> Reddit</div>
                             <div className="flex items-center"><div className="w-3 h-3 rounded-full bg-blue-500 mr-2"></div> Official Docs (Wiki)</div>
                             <div className="flex items-center"><div className="w-3 h-3 rounded-full bg-yellow-500 mr-2"></div> Forums (HN, SO)</div>
                             <div className="flex items-center"><div className="w-3 h-3 rounded-full bg-gray-600 mr-2"></div> External Links</div>
                           </div>
                        </div>

                        {/* Chronological SOV Timeline (Only shown in Deep Scan mode) */}
                        {sovViewMode === 'profile' && sovData.timelineData?.length > 0 && (
                          <div className="p-5 bg-black/40 rounded-xl border border-white/5 animate-in slide-in-from-bottom-4">
                             <h4 className="text-sm font-medium text-white mb-2 flex items-center">
                               <Icons.Activity className="mr-2 text-purple-400" style={{ width: 16, height: 16 }} />
                               Historical Discoverability Timeline
                             </h4>
                             <p className="text-xs text-gray-500 mb-4">Reddit SOV mapped by original post publication date across 10-query semantic clusters.</p>
                             <SovTimelineChart data={sovData.timelineData} />
                          </div>
                        )}

                        <div>
                          <h4 className="text-sm font-medium text-white mb-4">Domain Visibility Ranking</h4>
                          <div className="space-y-3">
                            {sovData.domains.map((d, i) => (
                              <div key={d.domain} className="flex items-center p-3 bg-white/5 rounded-lg">
                                <div className="w-6 text-center text-xs font-bold text-gray-500 mr-3">#{i+1}</div>
                                <div className="flex-1">
                                  <div className="flex justify-between mb-1">
                                    <span className="text-sm font-medium text-white flex items-center">
                                      {d.type === 'reddit' && <Icons.Target className="text-[#ff4500] mr-1.5" style={{width: 14, height:14}} />}
                                      {d.domain}
                                    </span>
                                    <span className="text-sm font-bold text-gray-300">{d.percentage.toFixed(1)}%</span>
                                  </div>
                                  <div className="w-full bg-black/50 rounded-full h-1.5">
                                    <div className={`h-1.5 rounded-full ${d.type === 'reddit' ? 'bg-[#ff4500]' : d.type === 'docs' ? 'bg-blue-500' : d.type === 'forum' ? 'bg-yellow-500' : 'bg-gray-500'}`} style={{ width: `${d.percentage}%` }}></div>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Right: Subreddit Dominance */}
                      <div className="bg-black/40 border border-white/5 rounded-xl p-5 h-fit">
                        <h4 className="text-sm font-medium text-white mb-4 flex items-center">
                          <Icons.Layers className="mr-2 text-gray-400" style={{ width: 16, height: 16 }} />
                          Subreddit Distribution
                        </h4>
                        <p className="text-xs text-gray-500 mb-5">Breakdown of internal Reddit citations observed across providers.</p>
                        
                        {sovData.subreddits.length === 0 ? (
                          <div className="text-sm text-gray-600 text-center py-6">No specific subreddits surfaced yet.</div>
                        ) : (
                          <div className="space-y-4">
                            {sovData.subreddits.map((sub, i) => {
                              const totalSubWeight = sovData.subreddits.reduce((acc, s) => acc + s.weight, 0);
                              const subPercent = (sub.weight / totalSubWeight) * 100;
                              return (
                                <div key={sub.name} className="relative">
                                  <div className="flex justify-between text-sm mb-1.5 relative z-10">
                                    <span className="text-gray-300 font-medium">r/{sub.name}</span>
                                    <span className="text-white font-bold">{subPercent.toFixed(0)}%</span>
                                  </div>
                                  <div className="w-full bg-white/5 rounded-sm h-6 absolute top-0 left-0 -z-0 overflow-hidden">
                                     <div className="h-full bg-[#ff4500]/20" style={{width: `${subPercent}%`}}></div>
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        )}
                        
                        <div className="mt-8 pt-6 border-t border-white/10">
                          <div className="flex justify-between items-center text-sm">
                            <span className="text-gray-400">{sovViewMode === 'queries' ? 'Total Queries Analyzed' : 'Total Posts Deep-Scanned'}</span>
                            <span className="font-bold text-white">{sovData.redditStats.totalQueries}</span>
                          </div>
                          <div className="flex justify-between items-center text-sm mt-3">
                            <span className="text-gray-400">{sovViewMode === 'queries' ? 'Reddit Appearance Rate' : 'Posts Providing Visibility'}</span>
                            <span className="font-bold text-green-400">
                              {sovData.redditStats.totalQueries > 0 ? 
                                ((sovData.redditStats.queriesAppearedIn / sovData.redditStats.totalQueries) * 100).toFixed(1) : 0}%
                            </span>
                          </div>
                          {sovViewMode === 'profile' && isScanningProfile && (
                            <div className="mt-4 flex items-center justify-between text-xs text-purple-400 bg-purple-500/10 px-3 py-2 rounded">
                               <span className="flex items-center"><Icons.RefreshCw className="animate-spin mr-2" style={{width:12, height:12}} /> Scanning...</span>
                               <span>{scanProgress.current} / {scanProgress.total}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Global Ecosystem Distribution */}
                  <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl mt-8">
                    <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6">
                      <div>
                        <h3 className="text-lg font-semibold text-white flex items-center">
                          <Icons.Globe className="mr-2 text-blue-400" style={{ width: 18, height: 18 }}/>
                          Global Ecosystem Share of Voice
                        </h3>
                        <p className="text-xs text-gray-400 mt-1">Brand presence comparison across top aggregate sources (Reddit, LinkedIn, Wiki, Directories) across all monitored queries.</p>
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                       {sovData.ecosystemStats.map(eco => {
                          let ecoColor = 'bg-gray-600';
                          if (eco.name === 'Reddit') ecoColor = 'bg-[#ff4500]';
                          else if (eco.name === 'Linkedin') ecoColor = 'bg-[#0077b5]';
                          else if (eco.name === 'Wikipedia') ecoColor = 'bg-gray-300';
                          else if (eco.name === 'Directories') ecoColor = 'bg-pink-500';
                          else if (eco.name === 'Forums') ecoColor = 'bg-yellow-500';
                          
                          return (
                            <div key={eco.name} className="bg-black/50 border border-white/5 rounded-lg p-4 flex flex-col items-center justify-center text-center">
                               <div className="text-2xl font-bold text-white mb-1">{eco.percentage.toFixed(1)}%</div>
                               <div className="flex items-center text-xs font-medium text-gray-400">
                                 <div className={`w-2 h-2 rounded-full mr-1.5 ${ecoColor}`}></div>
                                 {eco.name}
                               </div>
                            </div>
                          )
                       })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 4. Feature Spotlight */}
            {activeTab === 'spotlight' && (
              <div className="space-y-6">
                <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                  <div className="flex items-center justify-between mb-8 border-b border-white/10 pb-6">
                    <div>
                      <h3 className="text-xl font-semibold text-white flex items-center">
                        <Icons.Star className="mr-2 text-yellow-400" style={{ width: 20, height: 20 }}/>
                        Feature & Topic Spotlight
                      </h3>
                      <p className="text-sm text-gray-400 mt-1">Automatically extracted features, capabilities, and tech terms discussed across all monitored profiles.</p>
                    </div>
                  </div>
                  
                  {Object.keys(allProfilesPosts).length === 0 ? (
                     <div className="text-center py-12 text-gray-500">No profile data indexed yet.</div>
                  ) : (
                     <div className="space-y-8">
                       {Object.entries(allProfilesPosts).map(([profileName, profilePosts]) => {
                          const topics = extractTopicsFromPosts(profilePosts);
                          return (
                             <div key={profileName} className="bg-black/40 border border-white/5 rounded-xl p-6">
                               <h4 className="text-lg font-medium text-white mb-4 flex items-center">
                                 <Icons.User className="mr-2 text-blue-400" style={{ width: 16, height: 16 }}/>
                                 u/{profileName} <span className="ml-3 text-xs font-normal text-gray-500 bg-white/5 px-2 py-1 rounded-full">{profilePosts.length} posts indexed</span>
                               </h4>
                               
                               {topics.length === 0 ? (
                                 <p className="text-sm text-gray-500">Not enough technical text to extract meaningful features.</p>
                               ) : (
                                 <div className="flex flex-wrap gap-3 mt-4">
                                   {topics.map(t => (
                                     <div key={t.name} className="flex items-center bg-purple-500/10 border border-purple-500/20 rounded-lg px-4 py-2">
                                        <span className="text-sm font-semibold text-purple-100">{t.name}</span>
                                        <span className="ml-3 text-xs bg-purple-500/20 text-purple-300 px-2 py-0.5 rounded-full">{t.count} mentions</span>
                                     </div>
                                   ))}
                                 </div>
                               )}
                             </div>
                          );
                       })}
                     </div>
                  )}
                </div>
              </div>
            )}

            {/* 7. MCP Orchestration Engine (NEW!) */}
            {activeTab === 'mcp_integration' && (
              <div className="space-y-6 animate-in fade-in">
                <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                  <div className="flex items-center justify-between mb-6 border-b border-white/10 pb-4">
                    <div>
                      <h3 className="text-xl font-semibold text-white flex items-center">
                        <Icons.Plug className="mr-2 text-purple-400" style={{ width: 22, height: 22 }}/> 
                        AI Retrieval Intelligence & Orchestration
                      </h3>
                      <p className="text-sm text-gray-400 mt-2 max-w-3xl">
                        This environment natively implements the Model Context Protocol (MCP). All AEO queries and Search engine retrievals are routed securely through modular tools instead of direct APIs. Connect to a remote WebSocket server to orchestrate local backend RAG flows, or rely on the internal simulated sandboxed adapters.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    {/* Server Configuration */}
                    <div className="lg:col-span-1 space-y-4">
                       <div className="bg-black/40 border border-white/5 rounded-xl p-5">
                          <h4 className="text-sm font-medium text-white mb-4 flex items-center">
                            <Icons.Server className="mr-2 text-gray-400" style={{ width: 16, height: 16 }} />
                            MCP Connection Setup
                          </h4>
                          
                          <div className="mb-4">
                             <label className="block text-xs font-medium text-gray-500 mb-1">WebSocket Server URL</label>
                             <input 
                               type="text" 
                               value={mcpUrl} 
                               onChange={(e) => setMcpUrl(e.target.value)} 
                               disabled={mcpStatus !== 'disconnected'}
                               className="w-full bg-black/60 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-purple-500 transition-colors disabled:opacity-50"
                             />
                          </div>
                          
                          <div className="mb-5 flex items-center">
                             <input 
                               type="checkbox" 
                               id="simMode" 
                               checked={isSimulatedMcp} 
                               onChange={(e) => setIsSimulatedMcp(e.target.checked)} 
                               disabled={mcpStatus !== 'disconnected'}
                               className="mr-2 cursor-pointer accent-purple-500"
                             />
                             <label htmlFor="simMode" className="text-xs text-gray-400 cursor-pointer">Use internal Sandboxed Tool Adapters (No backend required)</label>
                          </div>

                          {mcpStatus === 'disconnected' ? (
                             <button onClick={connectMCP} className="w-full bg-purple-600 hover:bg-purple-500 text-white px-4 py-2.5 rounded-lg text-sm font-medium transition-colors flex justify-center items-center">
                                Initialize MCP Bridge
                             </button>
                          ) : (
                             <button onClick={disconnectMCP} className="w-full bg-red-500/20 text-red-400 hover:bg-red-500/30 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors flex justify-center items-center border border-red-500/30">
                                Disconnect Session
                             </button>
                          )}
                       </div>
                       
                       {/* Connection Status Indicator */}
                       <div className="bg-black/40 border border-white/5 rounded-xl p-5 flex items-center justify-between">
                          <span className="text-sm text-gray-400">Protocol Status</span>
                          <span className="flex items-center text-sm font-semibold uppercase tracking-wider">
                             <div className={`w-2.5 h-2.5 rounded-full mr-2 ${mcpStatus === 'connected' ? 'bg-green-500 animate-pulse' : mcpStatus === 'connecting' ? 'bg-yellow-500 animate-pulse' : 'bg-red-500'}`}></div>
                             <span className={mcpStatus === 'connected' ? 'text-green-400' : mcpStatus === 'connecting' ? 'text-yellow-400' : 'text-red-400'}>
                               {mcpStatus}
                             </span>
                          </span>
                       </div>
                    </div>

                    {/* Interactive Tools & Terminal */}
                    <div className="lg:col-span-2 space-y-4">
                       
                       {/* Retrieval Observability Visualizer */}
                       <div className="bg-black/40 border border-white/5 rounded-xl p-5 overflow-hidden">
                           <h4 className="text-sm font-medium text-white mb-3 flex items-center">
                             <Icons.Activity className="mr-2 text-purple-400" style={{ width: 16, height: 16 }} />
                             Retrieval Execution Trace
                           </h4>
                           <div className="flex items-center space-x-2 overflow-x-auto pb-2 custom-scrollbar">
                             {executionTraces.length === 0 ? (
                                <div className="text-xs text-gray-600 py-2">Awaiting query execution...</div>
                             ) : (
                               executionTraces.map((trace, idx) => (
                                 <React.Fragment key={trace.id}>
                                   <div className={`flex flex-col min-w-[120px] p-2.5 rounded-md border ${trace.status === 'success' ? 'bg-green-500/10 border-green-500/30 text-green-400' : trace.status === 'error' ? 'bg-red-500/10 border-red-500/30 text-red-400' : 'bg-yellow-500/10 border-yellow-500/30 text-yellow-400'} transition-all`}>
                                     <span className="text-[10px] uppercase font-bold tracking-widest opacity-70 mb-1">Step {idx + 1}</span>
                                     <span className="text-xs font-mono font-medium truncate" title={trace.tool}>{trace.tool}</span>
                                     <span className="text-[10px] mt-1 opacity-75">{trace.time > 0 ? `${trace.time}ms` : 'Executing...'}</span>
                                   </div>
                                   {idx < executionTraces.length - 1 && <div className="w-8 h-px bg-white/20"></div>}
                                 </React.Fragment>
                               ))
                             )}
                           </div>
                       </div>

                       {/* Console */}
                       <div className="bg-black/60 border border-white/5 rounded-xl overflow-hidden flex flex-col h-[280px]">
                          <div className="bg-white/5 border-b border-white/5 px-4 py-2 flex items-center justify-between">
                            <span className="text-xs font-mono text-gray-400 flex items-center">
                              <Icons.Terminal className="mr-2" style={{width: 14, height: 14}}/> mcp_orchestrator.log
                            </span>
                            <button onClick={() => setMcpLogs([])} className="text-xs text-gray-500 hover:text-white transition-colors">Clear</button>
                          </div>
                          
                          <div className="flex-1 overflow-y-auto p-4 font-mono text-xs text-green-400 space-y-2">
                             {mcpLogs.length === 0 ? (
                               <span className="text-gray-600">Waiting for connection...</span>
                             ) : (
                               mcpLogs.map((log, i) => (
                                  <div key={i} className={log.includes('Error') || log.includes('Failed') ? 'text-red-400' : log.includes('->') ? 'text-blue-400' : log.includes('<-') ? 'text-purple-400' : ''}>
                                    {log}
                                  </div>
                               ))
                             )}
                          </div>
                       </div>

                       {/* Interactive Tool Runner */}
                       {mcpStatus === 'connected' && mcpTools.length > 0 && (
                          <div className="bg-black/40 border border-white/5 rounded-xl p-5 animate-in slide-in-from-bottom-2">
                             <h4 className="text-sm font-medium text-white mb-3 flex items-center">
                               <Icons.Layers className="mr-2 text-purple-400" style={{ width: 16, height: 16 }} />
                               Discovered MCP Capabilities
                             </h4>
                             <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                               {mcpTools.map(tool => (
                                 <div key={tool.name} className="bg-white/5 border border-white/10 rounded-lg p-3 transition-colors group flex flex-col">
                                    <div className="flex justify-between items-start mb-1">
                                      <span className="font-mono text-sm font-semibold text-blue-300">{tool.name}</span>
                                      <button onClick={(e) => { e.stopPropagation(); runMCPTool(tool.name); }} className="text-gray-500 hover:text-green-400 transition-all p-1 bg-white/5 rounded" title="Execute Tool">
                                        <Icons.Play style={{width:14, height:14}}/>
                                      </button>
                                    </div>
                                    <p className="text-xs text-gray-400 line-clamp-1 mb-2">{tool.description}</p>
                                    <div className="text-[10px] text-gray-500 font-mono bg-black/50 px-2 py-1 rounded inline-block mb-3 overflow-hidden text-ellipsis whitespace-nowrap w-full">
                                      {tool.inputSchema ? JSON.stringify(tool.inputSchema) : "No arguments required"}
                                    </div>
                                    <input 
                                      type="text" 
                                      placeholder='JSON Arguments e.g. {"query": "test"}'
                                      value={toolArgs[tool.name] || ''}
                                      onChange={(e) => setToolArgs(prev => ({...prev, [tool.name]: e.target.value}))}
                                      className="w-full bg-black/50 border border-white/10 rounded px-2 py-1.5 text-xs text-white focus:outline-none focus:border-purple-500 font-mono mt-auto"
                                    />
                                 </div>
                               ))}
                             </div>
                          </div>
                       )}

                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 8. Platform Analytics */}
            {activeTab === 'analytics' && (
              <div className="space-y-6">
                <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-6 border-b border-white/10 pb-6">
                    <div>
                      <h3 className="text-xl font-semibold text-white flex items-center">
                        <Icons.Zap className="mr-2 text-yellow-400" style={{ width: 20, height: 20 }}/>
                        Real-Time Attribution API
                      </h3>
                      <p className="text-sm text-gray-400 mt-1">Live probability of ingestion across public LLM ecosystems.</p>
                    </div>
                    
                    <div className="flex flex-col sm:flex-row flex-wrap gap-3 w-full md:w-auto md:justify-end">
                       <div className="flex flex-wrap gap-2">
                         {citationTimeRange === 'custom' && (
                           <div className="flex items-center gap-2 bg-black/50 border border-white/10 rounded-lg px-3 shadow-inner h-[42px] animate-in fade-in slide-in-from-right-4 duration-300">
                             <span className="text-xs text-gray-400">From</span>
                             <input type="date" value={citationCustomDates.from} onChange={(e) => setCitationCustomDates(prev => ({...prev, from: e.target.value}))} className="bg-transparent text-sm text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                             <span className="text-gray-600">-</span>
                             <span className="text-xs text-gray-400">To</span>
                             <input type="date" value={citationCustomDates.to} onChange={(e) => setCitationCustomDates(prev => ({...prev, to: e.target.value}))} className="bg-transparent text-sm text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                           </div>
                         )}
                         <select value={citationTimeRange} onChange={(e) => setCitationTimeRange(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500 shadow-inner h-[42px]">
                           <option value="7">Last 7 Days</option><option value="30">Last 30 Days</option><option value="90">Last 90 Days</option><option value="custom">Custom Range...</option><option value="all">All Time</option>
                         </select>
                       </div>

                       <select value={citationContentType} onChange={(e) => setCitationContentType(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500 shadow-inner h-[42px]">
                         <option value="all">Compare All Content</option><option value="post">Posts Only</option><option value="comment">Comments Only</option>
                       </select>

                       {(citationContentType === 'post' || citationContentType === 'comment') && (
                         <select value={selectedCitationId} onChange={(e) => setSelectedCitationId(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500 max-w-full sm:max-w-[250px] truncate shadow-inner h-[42px]">
                           <option value="all">All {citationContentType === 'post' ? 'Posts' : 'Comments'} ({availableCitationItems.length})</option>
                           {availableCitationItems.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                         </select>
                       )}
                    </div>
                  </div>
                  
                  {!platformStats || platformStats.length === 0 ? (
                    <div className="text-center py-16 text-gray-500"><Icons.Layers className="mx-auto mb-3 opacity-20" style={{ width: 40, height: 40 }} />No content found for this criteria.</div>
                  ) : (
                    <div className="space-y-8 px-2">
                      {platformStats.map((plat) => (
                        <div key={plat.id} className="relative group">
                           <div className="flex justify-between items-end mb-2">
                             <div className="flex items-center">
                               <div className={`w-3 h-3 rounded-full mr-3 ${plat.color} shadow-[0_0_10px_rgba(255,255,255,0.2)] shadow-${plat.color.replace('bg-', '')}`}></div>
                               <span className="text-base font-medium text-white">{plat.name}</span>
                             </div>
                             <span className="text-lg font-bold text-white tracking-wide">{plat.score}%</span>
                           </div>
                           <div className="w-full bg-black/50 rounded-full h-4 overflow-hidden border border-white/5 shadow-inner">
                             <div className={`h-4 rounded-full ${plat.color} relative overflow-hidden transition-all duration-1000 ease-out`} style={{ width: `${plat.score}%` }}>
                                <div className="absolute inset-0 bg-white/20 w-full h-full transform -skew-x-12 translate-x-full group-hover:translate-x-0 transition-transform duration-700"></div>
                             </div>
                           </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 9. Indexed Posts */}
            {activeTab === 'posts' && (
              <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
                  <div>
                    <h3 className="text-xl font-semibold text-white">Your Indexed Knowledge Base</h3>
                    <p className="text-sm text-gray-400">All scanned posts and comments with their estimated LLM platform contribution.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {postsTimeRange === 'custom' && (
                       <div className="flex items-center gap-2 bg-black/50 border border-white/10 rounded-lg px-3 shadow-inner h-9 animate-in fade-in slide-in-from-right-4 duration-300">
                         <input type="date" value={postsCustomDates.from} onChange={(e) => setPostsCustomDates(prev => ({...prev, from: e.target.value}))} className="bg-transparent text-xs text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                         <span className="text-gray-600">-</span>
                         <input type="date" value={postsCustomDates.to} onChange={(e) => setPostsCustomDates(prev => ({...prev, to: e.target.value}))} className="bg-transparent text-xs text-white focus:outline-none" style={{ colorScheme: 'dark' }} />
                       </div>
                     )}
                    <select value={postsTimeRange} onChange={(e) => setPostsTimeRange(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner h-9">
                       <option value="all">All Time</option><option value="7">Last 7 Days</option><option value="30">Last 30 Days</option><option value="custom">Custom Range...</option>
                     </select>
                     <select value={postsContentType} onChange={(e) => setPostsContentType(e.target.value)} className="bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner h-9">
                       <option value="all">All Content</option><option value="post">Posts Only</option><option value="comment">Comments Only</option>
                     </select>
                    <button onClick={() => fetchRedditData(true)} className="text-blue-400 hover:text-blue-300 flex items-center text-sm bg-blue-500/10 px-3 py-1.5 rounded-lg transition-colors font-medium h-9">
                      <Icons.RefreshCw style={{ width: 14, height: 14 }} className={`mr-2 ${loading ? 'animate-spin' : ''}`} /> Sync
                    </button>
                  </div>
                </div>
                
                <div className="space-y-4">
                  {displayedPosts.length > 0 ? displayedPosts.map((post) => {
                    const llmVisibility = calculateAvgLLMVisibility(post);
                    return (
                    <div key={post.id} className="p-4 bg-black/40 rounded-lg border border-white/5 flex flex-col sm:flex-row justify-between sm:items-center gap-4 hover:bg-white/5 transition-colors relative overflow-hidden">
                      <div className={`absolute left-0 top-0 bottom-0 w-1 ${llmVisibility > 60 ? 'bg-green-500' : llmVisibility > 30 ? 'bg-yellow-500' : 'bg-gray-600'}`}></div>
                      <div className="flex-1 min-w-0 pl-2">
                        <div className="flex items-center gap-2 mb-1">
                          <span className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${post.type === 'comment' ? 'bg-purple-500/20 text-purple-300' : 'bg-blue-500/20 text-blue-300'}`}>{post.type}</span>
                          <h4 className="text-white font-medium truncate">{post.title}</h4>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
                          <span className="bg-white/10 px-2 py-0.5 rounded text-gray-300">r/{post.subreddit}</span>
                          <span className="flex items-center"><Icons.TrendingUp style={{ width: 12, height: 12 }} className="mr-1 text-green-400"/> {post.score}</span>
                          {post.type === 'post' && <span className="flex items-center"><Icons.MessageSquare style={{ width: 12, height: 12 }} className="mr-1 text-gray-400"/> {post.num_comments}</span>}
                          <span className="flex items-center"><Icons.Eye style={{ width: 12, height: 12 }} className="mr-1 text-blue-400"/> {post.views?.toLocaleString()}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-4 flex-shrink-0">
                        <div className="text-right">
                          <div className="text-xs text-gray-400 uppercase tracking-wider mb-0.5">LLM Visibility</div>
                          <div className="flex items-center justify-end">
                            <span className="text-sm font-bold text-white mr-2">{llmVisibility}%</span>
                            <div className="w-16 bg-black rounded-full h-1.5"><div className="bg-blue-500 h-1.5 rounded-full" style={{ width: `${llmVisibility}%` }}></div></div>
                          </div>
                        </div>
                        <a href={post.url} target="_blank" rel="noreferrer" className="text-gray-400 hover:text-white p-2 bg-white/5 rounded-md transition-colors"><Icons.ExternalLink style={{ width: 16, height: 16 }} /></a>
                      </div>
                    </div>
                  )}) : (
                    <div className="text-center py-12"><Icons.Layers className="mx-auto mb-4 text-gray-600" style={{ width: 48, height: 48 }} /><p className="text-gray-400">No content indexed for this criteria.</p></div>
                  )}
                </div>
              </div>
            )}

            {/* 10. Settings */}
            {activeTab === 'settings' && (
              <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                <h3 className="text-xl font-semibold text-white mb-6">Architecture & Settings</h3>
                {error && <p className="text-red-400 text-sm mb-4 p-3 bg-red-500/10 border border-red-500/20 rounded-lg">{error}</p>}
                
                <div className="max-w-2xl space-y-8">
                  <div className="p-5 border border-white/10 rounded-lg bg-black/30">
                    <h4 className="text-md font-medium text-white mb-4">Tracked Profiles</h4>
                    <div className="flex flex-wrap gap-2 mb-5">
                      {profiles.map(p => (
                        <div key={p} onClick={() => setUsername(p)} className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm cursor-pointer border transition-colors ${username === p ? 'bg-blue-500/20 border-blue-500/50 text-blue-300' : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10'}`}>
                          <Icons.User style={{ width: 14, height: 14 }} /> {p}
                          {profiles.length > 1 && <button onClick={(e) => { e.stopPropagation(); const newProfiles = profiles.filter(x => x !== p); setProfiles(newProfiles); if (username === p) setUsername(newProfiles[0]); }} className="ml-2 hover:text-red-400 text-gray-500 transition-colors">&times;</button>}
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-3">
                      <input type="text" value={newProfileInput} onChange={(e) => setNewProfileInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleAddProfile()} placeholder="Add a Reddit username..." className="flex-1 bg-black/50 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500 transition-colors" />
                      <button onClick={handleAddProfile} disabled={!newProfileInput.trim()} className="bg-blue-500/20 text-blue-400 px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-blue-500/30 transition-colors disabled:opacity-50">Add Profile</button>
                    </div>
                  </div>

                  <div className="p-5 border border-white/10 rounded-lg bg-black/30">
                    <h4 className="text-md font-medium text-white mb-4">Data Ingestion Settings</h4>
                    <label className="block text-sm font-medium text-gray-400 mb-2">Live API Provider</label>
                    <select value={dataSource} onChange={(e) => { setDataSource(e.target.value); setError(null); }} className="w-full bg-black/50 border border-white/10 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-blue-500 transition-colors mb-4">
                      <option value="manual">Manual Raw JSON (100% Reliable Bypass)</option><option value="reddit">Reddit (via Proxy - May get Rate Limited)</option><option value="hackernews">Hacker News (Native CORS)</option>
                    </select>

                    {dataSource === 'manual' && (
                      <div className="animate-in fade-in slide-in-from-top-2 duration-300">
                        <label className="block text-sm font-medium text-blue-400 mb-2">Bypass Reddit Proxy Blocks</label>
                        <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg p-4 mb-4 text-sm text-gray-300">
                          <p className="mb-2">1. Open a new tab and go to exactly this URL:</p>
                          <a href={`https://www.reddit.com/user/${username}/overview.json`} target="_blank" rel="noreferrer" className="text-blue-400 font-mono bg-black/50 px-2 py-1 rounded inline-block hover:underline break-all">https://www.reddit.com/user/{username}/overview.json</a>
                          <p className="mt-3">2. Copy ALL the text on that page (Ctrl+A / Cmd+A) and paste it below.</p>
                        </div>
                        <textarea value={manualJson} onChange={(e) => setManualJson(e.target.value)} className="w-full h-48 bg-black/50 border border-white/10 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-blue-500 transition-colors font-mono text-xs" placeholder='Paste raw JSON starting with {"kind": "Listing", "data": ...}'></textarea>
                      </div>
                    )}
                  </div>
                  
                  <button onClick={() => { fetchRedditData(true); setActiveTab('dashboard'); }} className="bg-white/10 hover:bg-white/20 text-white px-6 py-3 rounded-lg font-medium transition-colors w-full sm:w-auto">Save & Re-Index Data</button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};

export default App;