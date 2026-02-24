const express = require('express');
const axios = require('axios');
const xml2js = require('xml2js');
const cors = require('cors');
const cheerio = require('cheerio');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ═══ Saved News Storage ═══
const SAVED_NEWS_FILE = path.join(__dirname, 'data', 'saved_news.json');

// Ensure data directory exists
function ensureDataDir() {
    const dataDir = path.dirname(SAVED_NEWS_FILE);
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }
}

function loadSavedNews() {
    try {
        ensureDataDir();
        if (fs.existsSync(SAVED_NEWS_FILE)) {
            const data = fs.readFileSync(SAVED_NEWS_FILE, 'utf-8');
            return JSON.parse(data);
        }
    } catch (e) {
        console.error('Error loading saved news:', e.message);
    }
    return [];
}

function saveSavedNews(savedList) {
    try {
        ensureDataDir();
        fs.writeFileSync(SAVED_NEWS_FILE, JSON.stringify(savedList, null, 2), 'utf-8');
    } catch (e) {
        console.error('Error saving news:', e.message);
    }
}

// Get local network IP addresses
function getNetworkIPs() {
    const interfaces = os.networkInterfaces();
    const ips = [];
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                ips.push({ name, address: iface.address });
            }
        }
    }
    return ips;
}

// ═══ Image Cache on Disk ═══
const IMAGE_CACHE_DIR = path.join(__dirname, 'data', 'img_cache');

function ensureImageCacheDir() {
    if (!fs.existsSync(IMAGE_CACHE_DIR)) {
        fs.mkdirSync(IMAGE_CACHE_DIR, { recursive: true });
    }
}

function getImageHash(url) {
    return crypto.createHash('md5').update(url).digest('hex');
}

// Download an image and save to disk cache
async function downloadAndCacheImage(imageUrl) {
    if (!imageUrl) return '';

    const hash = getImageHash(imageUrl);
    const cachePath = path.join(IMAGE_CACHE_DIR, hash);

    // Check if already cached
    for (const ext of ['.jpg', '.png', '.webp', '.gif', '.svg']) {
        if (fs.existsSync(cachePath + ext)) {
            return `/api/img/${hash}${ext}`;
        }
    }

    try {
        let referer = '';
        try { referer = new URL(imageUrl).origin; } catch (e) { }

        const response = await axios.get(imageUrl, {
            responseType: 'arraybuffer',
            timeout: 10000,
            maxRedirects: 5,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
                'Referer': referer
            },
            validateStatus: (status) => status < 400
        });

        const contentType = response.headers['content-type'] || 'image/jpeg';
        if (!contentType.includes('image') && !contentType.includes('octet-stream') && !contentType.includes('svg')) {
            return '';
        }

        let ext = '.jpg';
        if (contentType.includes('png')) ext = '.png';
        else if (contentType.includes('webp')) ext = '.webp';
        else if (contentType.includes('gif')) ext = '.gif';
        else if (contentType.includes('svg')) ext = '.svg';

        ensureImageCacheDir();
        fs.writeFileSync(cachePath + ext, response.data);

        return `/api/img/${hash}${ext}`;
    } catch (error) {
        return '';
    }
}

// Batch download images to local cache
async function batchCacheImages(newsItems, concurrency = 10) {
    const withImages = newsItems.filter(item => item.imageUrl);
    if (withImages.length === 0) return;

    console.log(`  Caching ${withImages.length} images to disk...`);
    let cached = 0;
    let failed = 0;

    for (let i = 0; i < withImages.length; i += concurrency) {
        const batch = withImages.slice(i, i + concurrency);
        await Promise.allSettled(
            batch.map(async (item) => {
                const localPath = await downloadAndCacheImage(item.imageUrl);
                if (localPath) {
                    item.cachedImageUrl = localPath;
                    cached++;
                } else {
                    item.imageUrl = '';
                    failed++;
                }
            })
        );
    }

    console.log(`  Cached: ${cached}, Failed: ${failed}`);
}

// RSS Feed Sources
const RSS_FEEDS = {
    domestic: [
        { name: '연합뉴스', url: 'https://www.yonhapnewstv.co.kr/browse/feed/', category: '국내' },
        { name: 'SBS뉴스', url: 'https://news.sbs.co.kr/news/SectionRssFeed.do?sectionId=01&plink=RSSREADER', category: '국내' },
        { name: 'KBS뉴스', url: 'http://world.kbs.co.kr/rss/rss_news.htm?lang=k', category: '국내' },
        { name: 'MBC뉴스', url: 'https://imnews.imbc.com/rss/news/news_00.xml', category: '국내' },
        { name: '한겨레', url: 'https://www.hani.co.kr/rss/', category: '국내' },
        { name: '조선일보', url: 'https://www.chosun.com/arc/outboundfeeds/rss/?outputType=xml', category: '국내' },
    ],
    world: [
        { name: 'BBC World', url: 'http://feeds.bbci.co.uk/news/world/rss.xml', category: '세계' },
        { name: 'Reuters', url: 'https://news.google.com/rss/search?q=world+news&hl=en&gl=US&ceid=US:en', category: '세계' },
        { name: 'CNN', url: 'http://rss.cnn.com/rss/edition_world.rss', category: '세계' },
        { name: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml', category: '세계' },
        { name: 'Google News World', url: 'https://news.google.com/rss/topics/CAAqJggKIiBDQkFTRWdvSUwyMHZNRGx1YlY4U0FtdHZHZ0pMVWlnQVAB?hl=ko&gl=KR&ceid=KR:ko', category: '세계' },
        { name: 'Google News Korea', url: 'https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko', category: '국내' },
    ]
};

// Cache for news data
let newsCache = {
    domestic: [],
    world: [],
    lastUpdated: null
};

const CACHE_DURATION = 30 * 60 * 1000; // 30 minutes

// Extract image URL from various RSS item fields
function extractImageFromItem(item) {
    let imageUrl = '';

    // 1. media:content (can be array or object)
    if (!imageUrl) {
        const mc = item['media:content'];
        if (mc) {
            if (Array.isArray(mc)) {
                const img = mc.find(m => m.$ && m.$.medium === 'image' && m.$.url);
                imageUrl = img ? img.$.url : (mc[0] && mc[0].$ ? mc[0].$.url : '');
            } else if (mc.$ && mc.$.url) {
                imageUrl = mc.$.url;
            }
        }
    }

    // 2. media:thumbnail (can be array or object)
    if (!imageUrl) {
        const mt = item['media:thumbnail'];
        if (mt) {
            if (Array.isArray(mt)) {
                imageUrl = mt[0] && mt[0].$ ? mt[0].$.url : '';
            } else if (mt.$ && mt.$.url) {
                imageUrl = mt.$.url;
            }
        }
    }

    // 3. media:group > media:content
    if (!imageUrl && item['media:group']) {
        const mg = item['media:group'];
        const mc2 = mg['media:content'];
        if (mc2) {
            if (Array.isArray(mc2)) {
                const img = mc2.find(m => m.$ && m.$.url);
                imageUrl = img ? img.$.url : '';
            } else if (mc2.$ && mc2.$.url) {
                imageUrl = mc2.$.url;
            }
        }
    }

    // 4. enclosure
    if (!imageUrl && item.enclosure) {
        const enc = Array.isArray(item.enclosure) ? item.enclosure[0] : item.enclosure;
        if (enc && enc.$ && enc.$.url) {
            const type = enc.$.type || '';
            if (!type || type.startsWith('image')) {
                imageUrl = enc.$.url;
            }
        }
    }

    // 5. content:encoded (full HTML content)
    if (!imageUrl) {
        const encoded = item['content:encoded'] || '';
        const encStr = typeof encoded === 'object' ? encoded._ || '' : encoded;
        if (encStr) {
            const imgMatch = encStr.match(/<img[^>]+src=["']([^"']+)["']/i);
            if (imgMatch) imageUrl = imgMatch[1];
        }
    }

    // 6. description HTML
    if (!imageUrl) {
        const desc = item.description || item.summary || item.content || '';
        const descStr = typeof desc === 'object' ? desc._ || '' : desc;
        if (descStr) {
            const imgMatch = descStr.match(/<img[^>]+src=["']([^"']+)["']/i);
            if (imgMatch) imageUrl = imgMatch[1];
        }
    }

    // 7. image field directly
    if (!imageUrl && item.image) {
        if (typeof item.image === 'string') {
            imageUrl = item.image;
        } else if (item.image.url) {
            imageUrl = item.image.url;
        }
    }

    return imageUrl || '';
}

// Parse RSS feed
async function parseRSSFeed(feedInfo) {
    try {
        const response = await axios.get(feedInfo.url, {
            timeout: 8000,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'application/rss+xml, application/xml, text/xml, */*'
            }
        });

        const parser = new xml2js.Parser({
            explicitArray: false,
            ignoreAttrs: false,
            trim: true
        });

        const result = await parser.parseStringPromise(response.data);
        const items = [];

        // Handle different RSS structures
        let rssItems = [];
        if (result.rss && result.rss.channel) {
            rssItems = result.rss.channel.item || [];
        } else if (result.feed && result.feed.entry) {
            rssItems = result.feed.entry || [];
        }

        if (!Array.isArray(rssItems)) {
            rssItems = [rssItems];
        }

        for (const item of rssItems.slice(0, 15)) {
            try {
                const title = item.title && typeof item.title === 'object' ? item.title._ || item.title['#text'] || '' : item.title || '';

                // Handle multiple link formats
                let link = '';
                if (item.link) {
                    if (typeof item.link === 'string') {
                        link = item.link;
                    } else if (Array.isArray(item.link)) {
                        const htmlLink = item.link.find(l => l.$ && l.$.type === 'text/html');
                        link = htmlLink ? htmlLink.$.href : (item.link[0].$ ? item.link[0].$.href : item.link[0]);
                    } else if (item.link.$) {
                        link = item.link.$.href || '';
                    } else {
                        link = item.link._ || '';
                    }
                }

                const description = item.description || item.summary || item.content || '';
                const pubDate = item.pubDate || item.published || item.updated || '';

                // Extract image using comprehensive method
                let imageUrl = extractImageFromItem(item);

                // Clean description (remove HTML tags)
                let cleanDesc = typeof description === 'object' ? description._ || '' : description;
                cleanDesc = cleanDesc.replace(/<[^>]*>/g, '').trim();
                cleanDesc = cleanDesc.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');

                if (cleanDesc.length > 200) {
                    cleanDesc = cleanDesc.substring(0, 200) + '...';
                }

                const cleanTitle = title.replace(/<[^>]*>/g, '').trim();

                if (cleanTitle) {
                    items.push({
                        title: cleanTitle,
                        description: cleanDesc,
                        link,
                        imageUrl,
                        pubDate: pubDate ? new Date(pubDate).toISOString() : new Date().toISOString(),
                        source: feedInfo.name,
                        category: feedInfo.category
                    });
                }
            } catch (e) {
                // Skip malformed items
            }
        }

        return items;
    } catch (error) {
        console.log(`Failed to fetch ${feedInfo.name}: ${error.message}`);
        return [];
    }
}

// Try to extract OG image from article URL (enhanced)
async function fetchOGImage(url) {
    try {
        if (!url || url.length < 10) return '';

        const response = await axios.get(url, {
            timeout: 6000,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
            },
            maxRedirects: 5,
            validateStatus: (status) => status < 400
        });

        const $ = cheerio.load(response.data);

        // Try multiple meta tag formats
        const ogImage =
            $('meta[property="og:image"]').attr('content') ||
            $('meta[property="og:image:secure_url"]').attr('content') ||
            $('meta[property="og:image:url"]').attr('content') ||
            $('meta[name="twitter:image"]').attr('content') ||
            $('meta[name="twitter:image:src"]').attr('content') ||
            $('meta[itemprop="image"]').attr('content') ||
            $('meta[name="thumbnail"]').attr('content') ||
            $('link[rel="image_src"]').attr('href') || '';

        // Validate URL
        if (ogImage && (ogImage.startsWith('http://') || ogImage.startsWith('https://') || ogImage.startsWith('//'))) {
            // Fix protocol-relative URLs
            if (ogImage.startsWith('//')) {
                return 'https:' + ogImage;
            }
            return ogImage;
        }

        // Try to find first large image in the article body
        if (!ogImage) {
            const articleImg = $('article img[src], .article img[src], .news img[src], .content img[src]').first().attr('src');
            if (articleImg && (articleImg.startsWith('http') || articleImg.startsWith('//'))) {
                return articleImg.startsWith('//') ? 'https:' + articleImg : articleImg;
            }
        }

        return '';
    } catch (error) {
        return '';
    }
}

// Batch fetch OG images with concurrency limit
async function batchFetchOGImages(newsItems, concurrency = 8) {
    const withoutImages = newsItems.filter(item => !item.imageUrl && item.link);
    if (withoutImages.length === 0) return;

    console.log(`  Fetching OG images for ${withoutImages.length} articles...`);

    // Process in batches
    for (let i = 0; i < withoutImages.length; i += concurrency) {
        const batch = withoutImages.slice(i, i + concurrency);
        const results = await Promise.allSettled(
            batch.map(async (item) => {
                const imgUrl = await fetchOGImage(item.link);
                if (imgUrl) {
                    item.imageUrl = imgUrl;
                }
            })
        );
    }

    const found = withoutImages.filter(item => item.imageUrl).length;
    console.log(`  Found ${found}/${withoutImages.length} OG images`);
}

// Generate SVG placeholder for a news article
function generatePlaceholderSVG(title, source, category) {
    const colors = {
        '국내': { bg1: '#667eea', bg2: '#764ba2', accent: '#a78bfa' },
        '세계': { bg1: '#f093fb', bg2: '#f5576c', accent: '#fbbf24' },
    };
    const c = colors[category] || colors['국내'];

    // Take first 2 chars of title for display
    const chars = (title || '뉴스').substring(0, 2);
    const sourceText = (source || '').substring(0, 15);

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" style="stop-color:${c.bg1};stop-opacity:1"/>
      <stop offset="100%" style="stop-color:${c.bg2};stop-opacity:1"/>
    </linearGradient>
    <linearGradient id="shine" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" style="stop-color:rgba(255,255,255,0.15)"/>
      <stop offset="100%" style="stop-color:rgba(255,255,255,0)"/>
    </linearGradient>
  </defs>
  <rect width="400" height="300" fill="url(#bg)"/>
  <rect width="400" height="300" fill="url(#shine)"/>
  <circle cx="320" cy="60" r="80" fill="rgba(255,255,255,0.06)"/>
  <circle cx="80" cy="240" r="60" fill="rgba(255,255,255,0.04)"/>
  <text x="200" y="140" font-family="sans-serif" font-size="64" font-weight="900" fill="rgba(255,255,255,0.15)" text-anchor="middle" dominant-baseline="central">${chars}</text>
  <text x="200" y="200" font-family="sans-serif" font-size="14" fill="rgba(255,255,255,0.5)" text-anchor="middle">${sourceText}</text>
  <rect x="160" y="220" width="80" height="2" rx="1" fill="rgba(255,255,255,0.2)"/>
  <text x="200" y="250" font-family="sans-serif" font-size="11" fill="rgba(255,255,255,0.35)" text-anchor="middle">${category === '국내' ? 'DOMESTIC' : 'WORLD'} NEWS</text>
</svg>`;
}

// Fetch all news
async function fetchAllNews() {
    const now = Date.now();
    if (newsCache.lastUpdated && (now - newsCache.lastUpdated) < CACHE_DURATION) {
        return newsCache;
    }

    console.log('Fetching fresh news data...');

    const allFeeds = [...RSS_FEEDS.domestic, ...RSS_FEEDS.world];
    const results = await Promise.allSettled(
        allFeeds.map(feed => parseRSSFeed(feed))
    );

    const domesticNews = [];
    const worldNews = [];

    results.forEach((result) => {
        if (result.status === 'fulfilled') {
            result.value.forEach(item => {
                if (item.category === '국내') {
                    domesticNews.push(item);
                } else {
                    worldNews.push(item);
                }
            });
        }
    });

    // Sort by date
    domesticNews.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
    worldNews.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));

    const allItems = [...domesticNews, ...worldNews];
    const withImages = allItems.filter(i => i.imageUrl).length;
    console.log(`Fetched ${domesticNews.length} domestic, ${worldNews.length} world (${withImages} with images)`);

    // Pre-fetch OG images for items without images
    await batchFetchOGImages(allItems, 10);

    const finalWithImages = allItems.filter(i => i.imageUrl).length;
    console.log(`After OG fetch: ${finalWithImages}/${allItems.length} have images`);

    // Download and cache all images to local disk
    await batchCacheImages(allItems, 10);

    newsCache = {
        domestic: domesticNews,
        world: worldNews,
        lastUpdated: now
    };

    return newsCache;
}

// API: Get all news
app.get('/api/news', async (req, res) => {
    try {
        const cache = await fetchAllNews();
        res.json({
            success: true,
            domestic: cache.domestic,
            world: cache.world,
            lastUpdated: cache.lastUpdated
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// API: Search news by keyword
app.get('/api/news/search', async (req, res) => {
    try {
        const { keyword, category } = req.query;
        if (!keyword) {
            return res.status(400).json({ success: false, error: 'Keyword is required' });
        }

        const cache = await fetchAllNews();
        const searchTerm = keyword.toLowerCase();

        let results = [];
        if (category === 'domestic') {
            results = cache.domestic;
        } else if (category === 'world') {
            results = cache.world;
        } else {
            results = [...cache.domestic, ...cache.world];
        }

        const filtered = results.filter(item =>
            item.title.toLowerCase().includes(searchTerm) ||
            item.description.toLowerCase().includes(searchTerm)
        );

        // Also try to fetch from Google News RSS with keyword
        let googleResults = [];
        try {
            const encodedKeyword = encodeURIComponent(keyword);
            const googleFeed = {
                name: 'Google News',
                url: `https://news.google.com/rss/search?q=${encodedKeyword}&hl=ko&gl=KR&ceid=KR:ko`,
                category: category === 'world' ? '세계' : '국내'
            };
            googleResults = await parseRSSFeed(googleFeed);
        } catch (e) {
            // Google feed fail is ok
        }

        // Merge and deduplicate
        const allResults = [...filtered, ...googleResults];
        const seen = new Set();
        const deduplicated = allResults.filter(item => {
            const key = item.title.substring(0, 30);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });

        res.json({
            success: true,
            results: deduplicated,
            keyword,
            total: deduplicated.length
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// API: Get OG image for a URL
app.get('/api/og-image', async (req, res) => {
    try {
        const { url } = req.query;
        if (!url) {
            return res.status(400).json({ success: false, error: 'URL is required' });
        }
        const imageUrl = await fetchOGImage(url);
        res.json({ success: true, imageUrl });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// API: Proxy image to avoid CORS issues (enhanced)
app.get('/api/proxy-image', async (req, res) => {
    try {
        const { url } = req.query;
        if (!url) {
            return res.status(400).send('URL is required');
        }

        // Parse origin for Referer header
        let referer = '';
        try {
            const u = new URL(url);
            referer = u.origin;
        } catch (e) { }

        const response = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: 10000,
            maxRedirects: 5,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
                'Referer': referer,
                'Accept-Encoding': 'gzip, deflate, br'
            },
            validateStatus: (status) => status < 400
        });

        const contentType = response.headers['content-type'] || 'image/jpeg';

        // Validate it's actually an image
        if (!contentType.includes('image') && !contentType.includes('octet-stream')) {
            return res.status(404).send('Not an image');
        }

        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400'); // 24 hour cache
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(response.data);
    } catch (error) {
        // Return a placeholder SVG on error
        const title = req.query.title || '뉴스';
        const source = req.query.source || '';
        const category = req.query.category || '국내';
        const svg = generatePlaceholderSVG(title, source, category);
        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.send(svg);
    }
});

// API: Generate placeholder image
app.get('/api/placeholder', (req, res) => {
    const { title, source, category } = req.query;
    const svg = generatePlaceholderSVG(title || '뉴스', source || '', category || '국내');
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(svg);
});

// API: Serve cached images from local disk
app.get('/api/img/:filename', (req, res) => {
    const { filename } = req.params;

    // Security: only allow hash+extension format
    if (!/^[a-f0-9]+\.(jpg|png|webp|gif|svg)$/.test(filename)) {
        return res.status(400).send('Invalid filename');
    }

    const filePath = path.join(IMAGE_CACHE_DIR, filename);

    if (!fs.existsSync(filePath)) {
        // Return placeholder if cached image not found
        const svg = generatePlaceholderSVG('뉴스', '', '국내');
        res.setHeader('Content-Type', 'image/svg+xml');
        return res.send(svg);
    }

    const ext = path.extname(filename).toLowerCase();
    const mimeTypes = {
        '.jpg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml'
    };

    res.setHeader('Content-Type', mimeTypes[ext] || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(filePath);
});

// API: Force refresh cache
app.post('/api/news/refresh', async (req, res) => {
    try {
        newsCache.lastUpdated = null;
        const cache = await fetchAllNews();
        res.json({
            success: true,
            domestic: cache.domestic.length,
            world: cache.world.length
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ═══ Saved News API ═══

// GET: Get all saved news
app.get('/api/saved', (req, res) => {
    try {
        const saved = loadSavedNews();
        res.json({ success: true, saved, total: saved.length });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// POST: Save a news item
app.post('/api/saved', (req, res) => {
    try {
        const newsItem = req.body;
        if (!newsItem || !newsItem.title) {
            return res.status(400).json({ success: false, error: 'Invalid news item' });
        }

        const saved = loadSavedNews();

        // Check for duplicate (by title)
        const exists = saved.some(s => s.title === newsItem.title);
        if (exists) {
            return res.status(409).json({ success: false, error: 'Already saved' });
        }

        // Add savedAt timestamp and unique id
        newsItem.savedAt = new Date().toISOString();
        newsItem.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

        saved.unshift(newsItem); // Add to front
        saveSavedNews(saved);

        res.json({ success: true, item: newsItem, total: saved.length });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// DELETE: Remove a saved news item by id
app.delete('/api/saved/:id', (req, res) => {
    try {
        const { id } = req.params;
        let saved = loadSavedNews();
        const before = saved.length;
        saved = saved.filter(s => s.id !== id);

        if (saved.length === before) {
            return res.status(404).json({ success: false, error: 'Not found' });
        }

        saveSavedNews(saved);
        res.json({ success: true, total: saved.length });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// DELETE: Clear all saved news
app.delete('/api/saved', (req, res) => {
    try {
        saveSavedNews([]);
        res.json({ success: true, total: 0 });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

// ═══ Network Info API ═══
app.get('/api/network-info', (req, res) => {
    const ips = getNetworkIPs();
    res.json({
        success: true,
        port: PORT,
        ips: ips,
        urls: ips.map(ip => `http://${ip.address}:${PORT}`)
    });
});

// ═══ Start Server (bind to 0.0.0.0 for network access) ═══
app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🚀 Card News Server running!`);
    console.log(`   📍 로컬 접속: http://localhost:${PORT}`);

    const ips = getNetworkIPs();
    if (ips.length > 0) {
        console.log(`   🌐 네트워크 접속 (다른 기기에서):`);
        ips.forEach(ip => {
            console.log(`      → http://${ip.address}:${PORT}`);
        });
    }
    console.log('');

    // Pre-fetch news on startup
    fetchAllNews().then(() => {
        console.log('✅ Initial news data loaded');
    });
});
