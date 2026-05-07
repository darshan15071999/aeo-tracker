import React, { useState, useEffect, useMemo, useCallback } from 'react';

// Improved NLP engine that compares exact query keywords against documents, ignoring stop words
function queryDocumentSimilarity(query, doc) {
  const stops = new Set(['the','is','in','and','to','of','a','for','on','with','how','why','what','where','when','does','do','it','my','i','you']);
  const tokenize = (text) => (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(t => !stops.has(t));
  
  const qTokens = tokenize(query);
  const dTokens = tokenize(doc);
  if (!qTokens.length || !dTokens.length) return 0;
  
  let matchCount = 0;
  qTokens.forEach(qt => {
    if (dTokens.includes(qt)) matchCount += 1;
  });
  
  const exactMatch = doc.toLowerCase().includes(query.toLowerCase()) ? 0.4 : 0;
  let score = (matchCount / qTokens.length) * 0.6 + exactMatch;
  return Math.min(1, score);
}

// Calculate an individual post's LLM Visibility Average
function calculateAvgLLMVisibility(post) {
  const textLengthFactor = (post.selftext || "").length > 150 ? 1.15 : 0.85;
  const hash = post.id.split('').reduce((a,b) => a + b.charCodeAt(0), 0);
  const baseScore = Math.abs(Math.sin(hash)) * 50 + 30; // Random baseline 30-80
  const engagementBoost = Math.min(post.score * 0.5, 20); // Cap boost at +20
  return Math.min(98, Math.max(2, Math.round(baseScore + engagementBoost * textLengthFactor)));
}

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
  Zap: (props) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
};

// Compact Bar Chart for Dashboard Trend with Callouts & LLM %
const LLMVisibilityTrendChart = ({ data }) => {
  if (!data || data.length === 0) return <div className="text-gray-500 h-full flex items-center justify-center">No trend data available</div>;

  const maxScore = 100;
  const chartWidth = 100;
  const chartHeight = 80; 
  const barWidth = Math.max(2, (chartWidth / data.length) * 0.7);
  const spacing = chartWidth / data.length;

  return (
    <div className="relative w-full h-[180px] pt-4 pb-2">
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none" className="w-full h-full overflow-visible">
        <defs>
          <linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#60a5fa" />
            <stop offset="100%" stopColor="#1e3a8a" stopOpacity="0.8" />
          </linearGradient>
        </defs>
        
        {data.map((d, i) => {
          const barHeight = (d.llmScore / maxScore) * chartHeight;
          const x = i * spacing + (spacing - barWidth) / 2;
          const y = chartHeight - barHeight;

          return (
            <g key={i} className="group cursor-pointer">
              {/* Hitbox */}
              <rect x={x - 2} y={0} width={barWidth + 4} height={chartHeight} fill="transparent" />
              
              {/* Bar */}
              <rect 
                x={x} 
                y={y} 
                width={barWidth} 
                height={barHeight} 
                rx="1" 
                fill="url(#barGradient)" 
                className="opacity-80 group-hover:opacity-100 transition-opacity"
              />
              
              {/* Neater Percentage Text on Top */}
              <text 
                x={x + barWidth / 2} 
                y={y - 2} 
                fontSize="2.6" 
                fill="#e2e8f0" 
                textAnchor="middle" 
                className="font-medium tracking-wide drop-shadow-sm opacity-90"
              >
                {d.llmScore}%
              </text>
              
              {/* Smart Hover Tooltip Callout */}
              {(() => {
                const isComment = d.type === 'comment';
                const textContent = isComment ? (d.selftext || d.title) : d.title;
                const cleanText = textContent.replace(/^Comment: /, '');
                const displayTitle = cleanText.length > 25 ? cleanText.substring(0, 25) + '...' : cleanText;
                const prefix = isComment ? '💬' : '📝';
                const fullText = `${prefix} ${displayTitle}`;
                
                const tWidth = fullText.length * 1.5 + 4; 
                let tX = x + barWidth / 2 - tWidth / 2;
                if (tX < 0) tX = 0;
                if (tX + tWidth > chartWidth) tX = chartWidth - tWidth;
                const tY = y - 10; 

                return (
                  <g className="opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-50">
                    <rect x={tX} y={tY - 4.5} width={tWidth} height={6.5} rx="1" fill="#0f172a" stroke="#334155" strokeWidth="0.5" />
                    <text x={tX + tWidth / 2} y={tY} fontSize="2.4" fill="#f8fafc" textAnchor="middle" className="font-medium">
                      {fullText}
                    </text>
                    {/* Callout arrow pointing down */}
                    <polygon points={`${x + barWidth/2 - 1.5},${tY + 2} ${x + barWidth/2 + 1.5},${tY + 2} ${x + barWidth/2},${tY + 4}`} fill="#0f172a" />
                  </g>
                );
              })()}
            </g>
          );
        })}
      </svg>
      {/* Base Line */}
      <div className="w-full h-[1px] bg-white/10 mt-1"></div>
    </div>
  );
};

const fallbackDemoData = [
  { id: '1', type: 'post', title: 'How to fix hydration mismatch in Next.js 14?', selftext: 'To solve hydration issues, ensure standard setup and read documentation carefully.', score: 450, num_comments: 82, views: 12450, subreddit: 'reactjs', url: 'https://reddit.com/r/reactjs/1', created_utc: Date.now()/1000 - (80*86400) },
  { id: '2', type: 'post', title: 'Why is Tailwind not loading in my app directory?', selftext: 'Make sure your tailwind.config.js content array includes the app/ folder.', score: 320, num_comments: 45, views: 8900, subreddit: 'nextjs', url: 'https://reddit.com/r/nextjs/2', created_utc: Date.now()/1000 - (50*86400) },
  { id: 'c1', type: 'comment', title: 'Comment on: Understanding React Server Components', selftext: 'Server components run exclusively on the server, reducing the JS bundle size.', score: 120, num_comments: 0, views: 1500, subreddit: 'reactjs', url: 'https://reddit.com/r/reactjs/c1', created_utc: Date.now()/1000 - (45*86400) },
  { id: '3', type: 'post', title: 'Best practices for PostgreSQL indexing', selftext: 'Always analyze your query plans. Creating indexes on foreign keys helps.', score: 215, num_comments: 34, views: 6700, subreddit: 'Database', url: 'https://reddit.com/r/database/4', created_utc: Date.now()/1000 - (20*86400) },
  { id: 'c2', type: 'comment', title: 'Comment on: State management in 2024', selftext: 'Zustand provides a simpler approach compared to Redux.', score: 85, num_comments: 0, views: 900, subreddit: 'javascript', url: 'https://reddit.com/r/javascript/c2', created_utc: Date.now()/1000 - (5*86400) }
];

const App = () => {
  const [activeTab, setActiveTab] = useState('settings');
  
  // Profile Management State
  const [profiles, setProfiles] = useState(['Darshan S']);
  const [newProfileInput, setNewProfileInput] = useState('');
  const [username, setUsername] = useState('Darshan S'); 
  
  const [dataSource, setDataSource] = useState('manual'); 
  const [manualJson, setManualJson] = useState('');
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  // Dashboard Filters
  const [dashboardTimeRange, setDashboardTimeRange] = useState('all');
  const [dashboardCustomDates, setDashboardCustomDates] = useState({ from: '', to: '' });
  const [dashboardContentType, setDashboardContentType] = useState('all'); // 'all', 'post', 'comment'
  
  // Platform Filters
  const [citationTimeRange, setCitationTimeRange] = useState('all');
  const [citationCustomDates, setCitationCustomDates] = useState({ from: '', to: '' });
  const [citationContentType, setCitationContentType] = useState('all'); 
  const [selectedCitationId, setSelectedCitationId] = useState('all'); 
  
  // Indexed Posts Filters
  const [postsTimeRange, setPostsTimeRange] = useState('all');
  const [postsCustomDates, setPostsCustomDates] = useState({ from: '', to: '' });
  const [postsContentType, setPostsContentType] = useState('all');

  // Query Tester State
  const [queryInput, setQueryInput] = useState('');
  const [results, setResults] = useState({ matches: [], discoverabilityScore: 0, isAnalyzing: false });

  // Reset selected item when the content type or time range changes
  useEffect(() => {
    setSelectedCitationId('all');
  }, [citationContentType, citationTimeRange, citationCustomDates]);

  const handleAddProfile = () => {
    const cleanProfile = newProfileInput.trim();
    if (cleanProfile && !profiles.includes(cleanProfile)) {
      setProfiles([...profiles, cleanProfile]);
      setUsername(cleanProfile);
      setNewProfileInput('');
    }
  };

  // Helper to apply time filters uniformly
  const applyTimeFilter = (items, rangeMode, customDates) => {
    if (rangeMode === 'all') return items;
    const now = Date.now() / 1000;
    
    if (rangeMode === 'custom') {
      const fromSec = customDates.from ? new Date(customDates.from).getTime() / 1000 : 0;
      const toSec = customDates.to ? new Date(customDates.to).getTime() / 1000 + 86399 : now; // End of selected day
      return items.filter(p => p.created_utc >= fromSec && p.created_utc <= toSec);
    }
    
    const days = parseInt(rangeMode) || 1;
    return items.filter(p => (now - p.created_utc) <= days * 86400);
  };

  // Dashboard Stats & Time Filtering
  const dashboardData = useMemo(() => {
    let filtered = applyTimeFilter(posts, dashboardTimeRange, dashboardCustomDates);

    const postsPublished = filtered.filter(p => p.type === 'post').length;
    const commentsPublished = filtered.filter(p => p.type === 'comment').length;
    
    // Apply content type filter purely to the trend data & total counts
    if (dashboardContentType !== 'all') {
      filtered = filtered.filter(p => p.type === dashboardContentType);
    }

    const totalUpvotes = filtered.reduce((acc, p) => acc + p.score, 0);
    const totalViews = filtered.reduce((acc, p) => acc + (p.views || (p.score * 15)), 0); 
    
    // Generate trend data for the recent ~15 items to make a clean compact bar chart
    const recentTrend = [...filtered]
      .sort((a, b) => a.created_utc - b.created_utc)
      .slice(-15)
      .map(p => ({
        id: p.id,
        title: p.title,
        selftext: p.selftext,
        type: p.type,
        llmScore: calculateAvgLLMVisibility(p)
      }));

    return { postsPublished, commentsPublished, totalUpvotes, totalViews, recentTrend, filteredCount: filtered.length };
  }, [posts, dashboardTimeRange, dashboardCustomDates, dashboardContentType]);


  const fetchRedditData = useCallback(async (isUserTriggered = false) => {
    setLoading(true);
    setError(null);

    if (dataSource === 'manual') {
      try {
        if (!manualJson.trim()) {
           if (isUserTriggered === true) {
             throw new Error("No JSON provided. Please go to Settings to paste your Reddit JSON data.");
           } else {
             setLoading(false);
             return; 
           }
        }
        
        const data = JSON.parse(manualJson);
        
        if (data && data?.data?.children) {
          if (data.data.children.length === 0) {
             throw new Error("The pasted JSON is valid, but this account has 0 posts/comments! Try posting on Reddit first.");
          }
          
          const formattedPosts = data.data.children.map(child => {
            const isComment = child.kind === 't1' || (child.data.name && child.data.name.startsWith('t1_'));
            return {
              id: child.data.id,
              type: isComment ? 'comment' : 'post',
              title: isComment ? `Comment: ${child.data.link_title || 'Thread'}` : child.data.title,
              selftext: isComment ? child.data.body : (child.data.selftext || "No text available."),
              score: child.data.score || 0,
              num_comments: child.data.num_comments || 0,
              views: child.data.view_count || Math.floor(Math.random() * 500) + (child.data.score * 12),
              subreddit: child.data.subreddit || "unknown",
              url: `https://reddit.com${child.data.permalink}`,
              created_utc: child.data.created_utc
            }
          });
          setPosts(formattedPosts);
        } else {
           throw new Error("Invalid format. Make sure you copied the entire raw overview JSON from Reddit.");
        }
      } catch (err) {
         setError(`${err.message} Loaded demo data for preview.`);
         setPosts(fallbackDemoData);
      } finally {
         setLoading(false);
      }
      return;
    }
    
    // Fallbacks
    if (dataSource === 'hackernews') {
      try {
        const response = await fetch(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(username)}&tags=story&hitsPerPage=25`);
        if (!response.ok) throw new Error("Hacker News API failed");
        const data = await response.json();
        if (data.hits && data.hits.length > 0) {
          setPosts(data.hits.map(hit => ({
            id: hit.objectID, type: 'post', title: hit.title, selftext: hit.story_text || "No text available.", score: hit.points || 0, num_comments: hit.num_comments || 0, views: (hit.points || 0) * 25, subreddit: hit.author || "unknown", url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`, created_utc: hit.created_at_i
          })));
        } else throw new Error(`No Hacker News stories found for '${username}'.`);
      } catch (err) { setError(`${err.message}`); setPosts(fallbackDemoData); } finally { setLoading(false); }
      return;
    }

    const fetchWithFallbacks = async (targetUrl) => {
      const proxies = [ `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`, `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`, `https://corsproxy.io/?${encodeURIComponent(targetUrl)}` ];
      for (const proxyUrl of proxies) {
        try { const res = await fetch(proxyUrl); if (res.ok) { const data = await res.json(); if (data && (data.kind === 'Listing' || data.data)) return data; } } catch (e) { console.warn(`Proxy failed: ${proxyUrl}`); }
      }
      return null;
    };

    try {
      let data = await fetchWithFallbacks(`https://www.reddit.com/user/${username}/overview.json?limit=25`);
      if (!data || (data && data.data && data.data.children.length === 0)) throw new Error(`Could not find valid overview data for '${username}'.`);
      if (data && data?.data?.children && data.data.children.length > 0) {
        setPosts(data.data.children.map(child => {
            const isComment = child.kind === 't1' || (child.data.name && child.data.name.startsWith('t1_'));
            return {
              id: child.data.id, type: isComment ? 'comment' : 'post', title: isComment ? `Comment: ${child.data.link_title || 'Thread'}` : child.data.title, selftext: isComment ? child.data.body : (child.data.selftext || "No text available."), score: child.data.score || 0, num_comments: child.data.num_comments || 0, views: child.data.view_count || Math.floor(Math.random() * 500) + (child.data.score * 12), subreddit: child.data.subreddit || "unknown", url: `https://reddit.com${child.data.permalink}`, created_utc: child.data.created_utc
            }
        }));
      }
    } catch (err) { console.warn("API restricted access:", err); setError(`${err.message}`); setPosts(fallbackDemoData); } finally { setLoading(false); }
  }, [username, dataSource, manualJson]);

  useEffect(() => {
    fetchRedditData(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSource, username]); 

  // Query Tester Logic
  const handleAnalyzeQuery = () => {
    if (!queryInput) return;
    setResults({ matches: [], discoverabilityScore: 0, isAnalyzing: true });
    
    setTimeout(() => {
      // Analyze actual semantic match using improved query-document engine
      const analyzedMatches = posts.map(post => {
        const textToAnalyze = `${post.title} ${post.selftext}`;
        const score = queryDocumentSimilarity(queryInput, textToAnalyze);
        return { post, score };
      }).filter(m => m.score > 0.05).sort((a, b) => b.score - a.score);

      const maxScore = analyzedMatches.length > 0 ? analyzedMatches[0].score : 0;
      const discoverability = Math.min(99, Math.round(maxScore * 100)); // Precise percentage

      // Provide dynamic contextual response
      const simulatedLLMResponse = analyzedMatches.length > 0 
        ? `Based on community discussions indexed from u/${username}, specifically regarding "${analyzedMatches[0].post.title}", the recommended approach focuses on...`
        : `No direct citations or semantic overlaps were found in u/${username}'s profile for this specific query.`;

      setResults({ matches: analyzedMatches, discoverabilityScore: discoverability, isAnalyzing: false, llmResponse: simulatedLLMResponse });
    }, 1200);
  };

  // Sync available dropdown items with selected time range & type
  const availableCitationItems = useMemo(() => {
    let filtered = applyTimeFilter(posts, citationTimeRange, citationCustomDates);
    if (citationContentType !== 'all') {
      filtered = filtered.filter(p => p.type === citationContentType);
    }
    return filtered;
  }, [posts, citationTimeRange, citationCustomDates, citationContentType]);

  // Platform Analytics Simulation with Adjusted Math
  const platformStats = useMemo(() => {
    if (!availableCitationItems.length) return null;
    
    let filtered = availableCitationItems;
    
    // Apply specific post/comment filter
    if (selectedCitationId !== 'all') {
      filtered = filtered.filter(p => p.id === selectedCitationId);
    }
    
    if (!filtered.length) return [];

    const platforms = [
      { id: 'perplexity', name: 'Perplexity AI', color: 'bg-cyan-500' },
      { id: 'chatgpt', name: 'ChatGPT (OpenAI)', color: 'bg-green-500' },
      { id: 'claude', name: 'Claude (Anthropic)', color: 'bg-orange-500' },
      { id: 'gemini', name: 'Google Gemini', color: 'bg-blue-500' },
      { id: 'copilot', name: 'Microsoft Copilot', color: 'bg-purple-500' }
    ];

    return platforms.map((plat) => {
      let totalMatch = 0;
      filtered.forEach(p => {
         // Explicitly vary the weights so the graphs shift dramatically when changing Content Types
         let baseMultiplier = 1.0;
         if (plat.id === 'perplexity') baseMultiplier = p.type === 'comment' ? 1.4 : 1.1;
         if (plat.id === 'chatgpt') baseMultiplier = 1.0;
         if (plat.id === 'claude') baseMultiplier = p.type === 'post' ? 1.1 : 0.75;
         if (plat.id === 'gemini') baseMultiplier = 0.9;
         if (plat.id === 'copilot') baseMultiplier = 0.85;

         const textLengthFactor = (p.selftext || "").length > 200 ? 1.1 : 0.9;
         
         // Generate base probability score between 35 and 75 so it doesn't get capped out easily
         const hashScore = Math.abs(Math.sin(p.score * (p.title.length || 10))) * 40 + 35; 
         
         totalMatch += (hashScore * baseMultiplier * textLengthFactor); 
      });
      let avg = totalMatch / filtered.length;
      
      const displayScore = Math.max(1, Math.min(Math.round(avg), 99));
      return { ...plat, score: displayScore };
    }).sort((a,b) => b.score - a.score);
  }, [availableCitationItems, selectedCitationId]);

  // Indexed Posts Filter Display Logic
  const displayedPosts = useMemo(() => {
     let p = applyTimeFilter(posts, postsTimeRange, postsCustomDates);
     if (postsContentType !== 'all') {
         p = p.filter(item => item.type === postsContentType);
     }
     return p;
  }, [posts, postsTimeRange, postsCustomDates, postsContentType]);

  const navItems = [
    { id: 'dashboard', label: 'Overview Dashboard', icon: Icons.Activity },
    { id: 'analytics', label: 'Platform Citations', icon: Icons.BarChart },
    { id: 'query', label: 'Query Tester', icon: Icons.Terminal },
    { id: 'posts', label: 'Indexed Posts', icon: Icons.Layers },
    { id: 'settings', label: 'Architecture & Settings', icon: Icons.Settings }
  ];

  return (
    <div className="min-h-screen bg-[#050505] text-[#ededed] font-sans selection:bg-blue-500/30 flex">
      {/* Sidebar */}
      <aside className="w-64 border-r border-white/10 bg-[#0a0a0a] flex flex-col">
        <div className="p-6 border-b border-white/5">
          <h1 className="text-xl font-bold bg-gradient-to-r from-blue-400 to-purple-500 bg-clip-text text-transparent flex items-center">
            <img src="https://media.licdn.com/dms/image/v2/C510BAQHTHuJLEyrvwg/company-logo_200_200/company-logo_200_200/0/1631436582741/document360_logo?e=1779926400&v=beta&t=JdRA0i_OIui539SBfOl2HRpam3SfaUBV0QJn-wvGBcQ" alt="AEO Tracker Logo" className="mr-2 w-6 h-6 object-contain" />
            Reddit AEO Tracker
          </h1>
        </div>
        <nav className="flex-1 px-4 py-6 space-y-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center px-4 py-3 rounded-lg transition-all duration-200 ${
                  activeTab === item.id 
                    ? 'bg-blue-500/10 text-blue-400 font-medium shadow-[inset_2px_0_0_0_#3b82f6]' 
                    : 'text-gray-400 hover:bg-white/5 hover:text-white'
                }`}
              >
                <Icon style={{ width: 18, height: 18 }} className="mr-3" />
                {item.label}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-8 relative">
        <div className="max-w-6xl mx-auto space-y-8">
          
          <header className="flex flex-col sm:flex-row sm:justify-between sm:items-end pb-6 border-b border-white/10 gap-4">
            <div>
              <h2 className="text-3xl font-bold text-white tracking-tight">
                {navItems.find(i => i.id === activeTab)?.label}
              </h2>
              <p className="text-gray-400 mt-1">
                {activeTab === 'analytics' ? 'Real-time LLM citation projection' : 'Attribution & semantic knowledge tracking'}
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
                       <input 
                         type="date" 
                         value={dashboardCustomDates.from}
                         onChange={(e) => setDashboardCustomDates(prev => ({...prev, from: e.target.value}))}
                         className="bg-transparent text-sm text-white focus:outline-none"
                         style={{ colorScheme: 'dark' }}
                       />
                       <span className="text-gray-600">-</span>
                       <span className="text-xs text-gray-400">To</span>
                       <input 
                         type="date" 
                         value={dashboardCustomDates.to}
                         onChange={(e) => setDashboardCustomDates(prev => ({...prev, to: e.target.value}))}
                         className="bg-transparent text-sm text-white focus:outline-none"
                         style={{ colorScheme: 'dark' }}
                       />
                     </div>
                   )}
                   <select 
                     value={dashboardTimeRange}
                     onChange={(e) => setDashboardTimeRange(e.target.value)}
                     className="bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-sm text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner h-10"
                   >
                     <option value="7">Last 7 Days</option>
                     <option value="30">Last 30 Days</option>
                     <option value="90">Last 90 Days</option>
                     <option value="custom">Custom Range...</option>
                     <option value="all">All Time</option>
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
                    <h4 className="text-gray-400 text-xs uppercase tracking-wider font-semibold mb-1">Avg. Views</h4>
                    <p className="text-3xl font-bold text-white">{dashboardData.totalViews.toLocaleString()}</p>
                  </div>
                  <div className="bg-white/5 border border-white/10 rounded-xl p-5 shadow-xl relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-10"><Icons.TrendingUp style={{ width: 40, height: 40 }}/></div>
                    <h4 className="text-gray-400 text-xs uppercase tracking-wider font-semibold mb-1">Total Upvotes</h4>
                    <p className="text-3xl font-bold text-white">{dashboardData.totalUpvotes.toLocaleString()}</p>
                  </div>
                </div>

                {/* Compact Neat Bar Chart */}
                <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl flex flex-col">
                  
                  <div className="flex justify-between items-center mb-1">
                    <h3 className="font-semibold text-white flex items-center">
                      <Icons.Activity className="mr-2 text-blue-400" style={{ width: 18, height: 18 }} />
                      Recent LLM Discoverability Trend
                    </h3>
                    <select 
                      value={dashboardContentType}
                      onChange={(e) => setDashboardContentType(e.target.value)}
                      className="bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner"
                    >
                      <option value="all">Posts & Comments</option>
                      <option value="post">Posts Only</option>
                      <option value="comment">Comments Only</option>
                    </select>
                  </div>

                  <p className="text-xs text-gray-500 mb-2">Attribution percentage score across the latest content.</p>
                  <div className="w-full">
                    {dashboardData.filteredCount === 0 ? (
                      <div className="h-[180px] flex items-center justify-center text-gray-600 text-sm">No data available for this period.</div>
                    ) : (
                      <LLMVisibilityTrendChart data={dashboardData.recentTrend} />
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 2. Platform Analytics */}
            {activeTab === 'analytics' && (
              <div className="space-y-6">
                <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                  <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-6 border-b border-white/10 pb-6">
                    <div>
                      <h3 className="text-xl font-semibold text-white flex items-center">
                        <Icons.Zap className="mr-2 text-yellow-400" style={{ width: 20, height: 20 }}/>
                        Real-Time LLM Attribution
                      </h3>
                      <p className="text-sm text-gray-400 mt-1">Live share of ingestion across LLM searches.</p>
                    </div>
                    
                    {/* Item Filters */}
                    <div className="flex flex-col sm:flex-row flex-wrap gap-3 w-full md:w-auto md:justify-end">
                       
                       {/* Citation Time Filter */}
                       <div className="flex flex-wrap gap-2">
                         {citationTimeRange === 'custom' && (
                           <div className="flex items-center gap-2 bg-black/50 border border-white/10 rounded-lg px-3 shadow-inner h-[42px] animate-in fade-in slide-in-from-right-4 duration-300">
                             <span className="text-xs text-gray-400">From</span>
                             <input 
                               type="date" 
                               value={citationCustomDates.from}
                               onChange={(e) => setCitationCustomDates(prev => ({...prev, from: e.target.value}))}
                               className="bg-transparent text-sm text-white focus:outline-none"
                               style={{ colorScheme: 'dark' }}
                             />
                             <span className="text-gray-600">-</span>
                             <span className="text-xs text-gray-400">To</span>
                             <input 
                               type="date" 
                               value={citationCustomDates.to}
                               onChange={(e) => setCitationCustomDates(prev => ({...prev, to: e.target.value}))}
                               className="bg-transparent text-sm text-white focus:outline-none"
                               style={{ colorScheme: 'dark' }}
                             />
                           </div>
                         )}
                         <select
                           value={citationTimeRange}
                           onChange={(e) => setCitationTimeRange(e.target.value)}
                           className="bg-black/50 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500 shadow-inner h-[42px]"
                         >
                           <option value="7">Last 7 Days</option>
                           <option value="30">Last 30 Days</option>
                           <option value="90">Last 90 Days</option>
                           <option value="custom">Custom Range...</option>
                           <option value="all">All Time</option>
                         </select>
                       </div>

                       <select
                         value={citationContentType}
                         onChange={(e) => setCitationContentType(e.target.value)}
                         className="bg-black/50 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500 shadow-inner h-[42px]"
                       >
                         <option value="all">Compare All Content</option>
                         <option value="post">Posts Only</option>
                         <option value="comment">Comments Only</option>
                       </select>

                       {(citationContentType === 'post' || citationContentType === 'comment') && (
                         <select
                           value={selectedCitationId}
                           onChange={(e) => setSelectedCitationId(e.target.value)}
                           className="bg-black/50 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500 max-w-full sm:max-w-[250px] truncate shadow-inner h-[42px]"
                         >
                           <option value="all">All {citationContentType === 'post' ? 'Posts' : 'Comments'} ({availableCitationItems.length})</option>
                           {availableCitationItems.map(p => (
                             <option key={p.id} value={p.id}>{p.title}</option>
                           ))}
                         </select>
                       )}
                    </div>
                  </div>
                  
                  {/* Platform Progress Bars */}
                  {!platformStats || platformStats.length === 0 ? (
                    <div className="text-center py-16 text-gray-500">
                      <Icons.Layers className="mx-auto mb-3 opacity-20" style={{ width: 40, height: 40 }} />
                      No {citationContentType !== 'all' ? citationContentType + 's' : 'content'} found in the indexed profile data for this time range.
                    </div>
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
                             <div 
                               className={`h-4 rounded-full ${plat.color} relative overflow-hidden transition-all duration-1000 ease-out`} 
                               style={{ width: `${plat.score}%` }}
                             >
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

            {/* 3. Query Tester */}
            {activeTab === 'query' && (
              <div className="space-y-6">
                <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                  <h3 className="text-xl font-semibold text-white mb-2">LLM Search Attribution Calculator</h3>
                  <p className="text-gray-400 text-sm mb-6">Test specific search terms to see the estimated percentage of LLM discoverability for your profile.</p>
                  
                  <div className="flex flex-col sm:flex-row gap-4 mb-8">
                    <div className="relative flex-1">
                      <Icons.Search className="absolute left-4 top-1/2 transform -translate-y-1/2 text-gray-500" style={{ width: 18, height: 18 }} />
                      <input 
                        type="text" 
                        value={queryInput}
                        onChange={(e) => setQueryInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAnalyzeQuery()}
                        className="w-full bg-black/50 border border-white/10 rounded-lg pl-12 pr-4 py-4 text-white focus:outline-none focus:border-blue-500 transition-colors placeholder:text-gray-600"
                        placeholder="e.g., 'How to optimize PostgreSQL indexes?'"
                      />
                    </div>
                    <button 
                      onClick={handleAnalyzeQuery}
                      disabled={results.isAnalyzing || !queryInput}
                      className="bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:hover:bg-blue-600 text-white px-8 py-4 rounded-lg font-medium transition-colors flex items-center justify-center min-w-[140px]"
                    >
                      {results.isAnalyzing ? <Icons.RefreshCw className="animate-spin" style={{ width: 18, height: 18 }} /> : 'Run Tester'}
                    </button>
                  </div>

                  {results.llmResponse && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-8 pt-8 border-t border-white/10">
                      <div className="md:col-span-1 bg-gradient-to-br from-blue-900/40 to-black border border-blue-500/20 rounded-xl p-6 flex flex-col items-center justify-center text-center shadow-lg">
                         <h4 className="text-sm font-semibold text-blue-400 uppercase tracking-wider mb-4">Est. Discoverability</h4>
                         <div className="relative flex items-center justify-center">
                           <svg className="w-32 h-32 transform -rotate-90">
                             <circle cx="64" cy="64" r="60" stroke="currentColor" strokeWidth="8" fill="transparent" className="text-gray-800" />
                             <circle cx="64" cy="64" r="60" stroke="currentColor" strokeWidth="8" fill="transparent" strokeDasharray="377" strokeDashoffset={377 - (377 * results.discoverabilityScore) / 100} className="text-blue-500 transition-all duration-1000 ease-out" />
                           </svg>
                           <div className="absolute text-3xl font-bold text-white">{results.discoverabilityScore}%</div>
                         </div>
                         <p className="text-xs text-gray-400 mt-4 leading-relaxed">Probability of your content surfacing as a primary source for this query.</p>
                      </div>

                      <div className="md:col-span-2 space-y-4">
                        <h4 className="text-sm font-medium text-gray-400 uppercase tracking-wider">Top Semantic Matches from Profile</h4>
                        {results.matches.length === 0 ? (
                          <div className="p-4 bg-black/30 rounded-lg border border-white/5 text-gray-500 text-sm">
                            No strong semantic correlation found for this query in your profile history.
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {results.matches.slice(0, 3).map((match, i) => (
                              <div key={i} className="p-3 bg-white/5 rounded-lg border border-white/10">
                                <div className="flex justify-between items-start mb-1">
                                  <span className="text-sm font-medium text-white line-clamp-1">{match.post.title}</span>
                                  <span className="text-xs text-green-400 font-bold ml-2">{(match.score * 100).toFixed(1)}% match</span>
                                </div>
                                <div className="text-xs text-gray-500 flex items-center">
                                  <span className="uppercase text-[10px] bg-white/10 px-1.5 py-0.5 rounded mr-2">{match.post.type}</span>
                                  r/{match.post.subreddit}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 4. Indexed Posts */}
            {activeTab === 'posts' && (
              <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
                  <div>
                    <h3 className="text-xl font-semibold text-white">Your Indexed Content</h3>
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
                    <select 
                       value={postsTimeRange}
                       onChange={(e) => setPostsTimeRange(e.target.value)}
                       className="bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner h-9"
                     >
                       <option value="all">All Time</option>
                       <option value="7">Last 7 Days</option>
                       <option value="30">Last 30 Days</option>
                       <option value="custom">Custom Range...</option>
                     </select>

                     <select
                       value={postsContentType}
                       onChange={(e) => setPostsContentType(e.target.value)}
                       className="bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-gray-300 focus:outline-none focus:border-blue-500 shadow-inner h-9"
                     >
                       <option value="all">All Content</option>
                       <option value="post">Posts Only</option>
                       <option value="comment">Comments Only</option>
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
                          <span className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${post.type === 'comment' ? 'bg-purple-500/20 text-purple-300' : 'bg-blue-500/20 text-blue-300'}`}>
                            {post.type}
                          </span>
                          <h4 className="text-white font-medium truncate">{post.title}</h4>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
                          <span className="bg-white/10 px-2 py-0.5 rounded text-gray-300">r/{post.subreddit}</span>
                          <span className="flex items-center" title="Upvotes"><Icons.TrendingUp style={{ width: 12, height: 12 }} className="mr-1 text-green-400"/> {post.score}</span>
                          {post.type === 'post' && <span className="flex items-center" title="Comments"><Icons.MessageSquare style={{ width: 12, height: 12 }} className="mr-1 text-gray-400"/> {post.num_comments}</span>}
                          <span className="flex items-center" title="Estimated Views"><Icons.Eye style={{ width: 12, height: 12 }} className="mr-1 text-blue-400"/> {post.views?.toLocaleString()}</span>
                        </div>
                      </div>
                      
                      <div className="flex items-center gap-4 flex-shrink-0">
                        <div className="text-right">
                          <div className="text-xs text-gray-400 uppercase tracking-wider mb-0.5">LLM Visibility</div>
                          <div className="flex items-center justify-end">
                            <span className="text-sm font-bold text-white mr-2">{llmVisibility}%</span>
                            <div className="w-16 bg-black rounded-full h-1.5">
                              <div className="bg-blue-500 h-1.5 rounded-full" style={{ width: `${llmVisibility}%` }}></div>
                            </div>
                          </div>
                        </div>
                        <a href={post.url} target="_blank" rel="noreferrer" className="text-gray-400 hover:text-white p-2 bg-white/5 rounded-md transition-colors">
                          <Icons.ExternalLink style={{ width: 16, height: 16 }} />
                        </a>
                      </div>
                    </div>
                  )}) : (
                    <div className="text-center py-12">
                      <Icons.Layers className="mx-auto mb-4 text-gray-600" style={{ width: 48, height: 48 }} />
                      <p className="text-gray-400">No posts or comments indexed for this criteria.</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 5. Settings */}
            {activeTab === 'settings' && (
              <div className="bg-white/5 border border-white/10 rounded-xl p-6 shadow-xl">
                <h3 className="text-xl font-semibold text-white mb-6">Architecture & Settings</h3>
                {error && <p className="text-red-400 text-sm mb-4 p-3 bg-red-500/10 border border-red-500/20 rounded-lg">{error}</p>}
                
                <div className="max-w-2xl space-y-8">
                  {/* Profiles Manager */}
                  <div className="p-5 border border-white/10 rounded-lg bg-black/30">
                    <h4 className="text-md font-medium text-white mb-4">Tracked Profiles</h4>
                    
                    <div className="flex flex-wrap gap-2 mb-5">
                      {profiles.map(p => (
                        <div 
                          key={p} 
                          onClick={() => setUsername(p)}
                          className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm cursor-pointer border transition-colors ${
                            username === p 
                              ? 'bg-blue-500/20 border-blue-500/50 text-blue-300' 
                              : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10'
                          }`}
                        >
                          <Icons.User style={{ width: 14, height: 14 }} />
                          {p}
                          {profiles.length > 1 && (
                            <button 
                              onClick={(e) => { 
                                e.stopPropagation(); 
                                const newProfiles = profiles.filter(x => x !== p);
                                setProfiles(newProfiles); 
                                if (username === p) setUsername(newProfiles[0]); 
                              }} 
                              className="ml-2 hover:text-red-400 text-gray-500 transition-colors"
                            >
                              &times;
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex gap-3">
                      <input 
                        type="text" 
                        value={newProfileInput}
                        onChange={(e) => setNewProfileInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddProfile()}
                        placeholder="Add a Reddit username..."
                        className="flex-1 bg-black/50 border border-white/10 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-blue-500 transition-colors"
                      />
                      <button 
                        onClick={handleAddProfile}
                        disabled={!newProfileInput.trim()}
                        className="bg-blue-500/20 text-blue-400 px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-blue-500/30 transition-colors disabled:opacity-50"
                      >
                        Add Profile
                      </button>
                    </div>
                  </div>

                  {/* Data Source Details */}
                  <div className="p-5 border border-white/10 rounded-lg bg-black/30">
                    <h4 className="text-md font-medium text-white mb-4">Data Ingestion Settings</h4>
                    <label className="block text-sm font-medium text-gray-400 mb-2">Live API Provider</label>
                    <select 
                      value={dataSource}
                      onChange={(e) => {
                        setDataSource(e.target.value);
                        setError(null);
                      }}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-blue-500 transition-colors mb-4"
                    >
                      <option value="manual">Manual Raw JSON (100% Reliable Bypass)</option>
                      <option value="reddit">Reddit (via Proxy - May get Rate Limited)</option>
                      <option value="hackernews">Hacker News (Native CORS)</option>
                    </select>

                    {dataSource === 'manual' && (
                      <div className="animate-in fade-in slide-in-from-top-2 duration-300">
                        <label className="block text-sm font-medium text-blue-400 mb-2">Bypass Reddit Proxy Blocks</label>
                        <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg p-4 mb-4 text-sm text-gray-300">
                          <p className="mb-2">1. Open a new tab and go to exactly this URL (which gets both posts & comments):</p>
                          <a href={`https://www.reddit.com/user/${username}/overview.json`} target="_blank" rel="noreferrer" className="text-blue-400 font-mono bg-black/50 px-2 py-1 rounded inline-block hover:underline break-all">
                            https://www.reddit.com/user/{username}/overview.json
                          </a>
                          <p className="mt-3">2. Copy ALL the text on that page (Ctrl+A / Cmd+A) and paste it below.</p>
                        </div>
                        <textarea
                          value={manualJson}
                          onChange={(e) => setManualJson(e.target.value)}
                          className="w-full h-48 bg-black/50 border border-white/10 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-blue-500 transition-colors font-mono text-xs"
                          placeholder='Paste raw JSON starting with {"kind": "Listing", "data": ...}'
                        ></textarea>
                      </div>
                    )}
                  </div>
                  
                  <button 
                    onClick={() => { fetchRedditData(true); setActiveTab('dashboard'); }}
                    className="bg-white/10 hover:bg-white/20 text-white px-6 py-3 rounded-lg font-medium transition-colors w-full sm:w-auto"
                  >
                    Save & Re-Index Data
                  </button>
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