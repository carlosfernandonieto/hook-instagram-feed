// server.js - Instagram OAuth Server for Render
const express = require("express");
const cors = require("cors");
const fetch = require("node-fetch");

const app = express();
app.use(cors());
app.use(express.json());

// Environment variables (set in Render dashboard)
const {
  INSTAGRAM_APP_ID,
  INSTAGRAM_APP_SECRET,
  ZAPIER_STORAGE_SECRET,
  REDIRECT_URI,
  WEBFLOW_URL,
} = process.env;

const ZAPIER_STORE = `https://store.zapier.com/api/records?secret=${ZAPIER_STORAGE_SECRET}`;

// ============================================
// HELPER FUNCTIONS
// ============================================

async function getStoredData() {
  try {
    const res = await fetch(ZAPIER_STORE);
    return await res.json();
  } catch (e) {
    console.error("Storage read error:", e);
    return {};
  }
}

async function saveData(data) {
  try {
    await fetch(ZAPIER_STORE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  } catch (e) {
    console.error("Storage write error:", e);
  }
}

// ============================================
// ROUTES
// ============================================

// Health check
app.get("/", (req, res) => {
  res.json({
    status: "ok",
    service: "Instagram OAuth Server",
    endpoints: ["/auth", "/callback", "/feed", "/refresh", "/status"],
  });
});

// Start OAuth flow
app.get("/auth", (req, res) => {
  const params = new URLSearchParams({
    enable_fb_login: "0",
    force_authentication: "1",
    client_id: INSTAGRAM_APP_ID,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope: "instagram_business_basic,instagram_business_content_publish",
  });

  res.redirect(`https://www.instagram.com/oauth/authorize?${params}`);
});

// OAuth callback - handle the redirect from Instagram
app.get("/callback", async (req, res) => {
  const { code, error, error_description } = req.query;

  // Handle errors
  if (error || !code) {
    return res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Connection Failed</title>
        <style>
          body{font-family:-apple-system,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f5f5f5}
          .card{background:#fff;padding:48px;border-radius:16px;text-align:center;box-shadow:0 4px 24px rgba(0,0,0,0.1);max-width:400px}
          .icon{font-size:56px;margin-bottom:16px}
          h1{margin:0 0 8px;color:#262626;font-size:24px}
          p{color:#8e8e8e;margin:0 0 24px;line-height:1.5}
          a{color:#E1306C;text-decoration:none;font-weight:600}
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon">❌</div>
          <h1>Connection Failed</h1>
          <p>${error_description || error || "Authorization was cancelled"}</p>
          <a href="/auth">Try Again</a>
        </div>
      </body>
      </html>
    `);
  }

  try {
    // Step 1: Exchange code for short-lived token
    const tokenRes = await fetch(
      "https://api.instagram.com/oauth/access_token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: INSTAGRAM_APP_ID,
          client_secret: INSTAGRAM_APP_SECRET,
          grant_type: "authorization_code",
          redirect_uri: REDIRECT_URI,
          code,
        }),
      },
    );

    const tokenData = await tokenRes.json();
    console.log("Token response:", tokenData);

    if (tokenData.error_message || !tokenData.access_token) {
      throw new Error(tokenData.error_message || "Failed to get access token");
    }

    // Step 2: Exchange for long-lived token (60 days)
    const longRes = await fetch(
      `https://graph.instagram.com/access_token?` +
        `grant_type=ig_exchange_token&` +
        `client_secret=${INSTAGRAM_APP_SECRET}&` +
        `access_token=${tokenData.access_token}`,
    );

    const longData = await longRes.json();
    console.log("Long-lived token response:", longData);

    if (!longData.access_token) {
      throw new Error("Failed to get long-lived token");
    }

    // Step 3: Get user profile
    const profileRes = await fetch(
      `https://graph.instagram.com/me?fields=id,username&access_token=${longData.access_token}`,
    );
    const profileData = await profileRes.json();

    // Step 4: Save everything to Zapier Storage
    await saveData({
      instagram_token: longData.access_token,
      instagram_user_id: tokenData.user_id,
      instagram_username: profileData.username,
      expires_in: longData.expires_in,
      connected_at: new Date().toISOString(),
      expires_at: new Date(
        Date.now() + longData.expires_in * 1000,
      ).toISOString(),
    });

    // Success page
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Connected!</title>
        <style>
          body{font-family:-apple-system,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:linear-gradient(135deg,#667eea 0%,#764ba2 100%)}
          .card{background:#fff;padding:48px;border-radius:20px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,0.3);max-width:420px}
          .icon{font-size:64px;margin-bottom:20px}
          h1{margin:0 0 8px;color:#262626;font-size:28px}
          .username{color:#E1306C;font-weight:600;font-size:18px;margin-bottom:16px}
          p{color:#8e8e8e;margin:0 0 24px;line-height:1.6}
          .btn{display:inline-block;background:linear-gradient(45deg,#f09433,#e6683c,#dc2743,#cc2366,#bc1888);color:#fff;text-decoration:none;padding:14px 32px;border-radius:10px;font-weight:600;font-size:16px;transition:transform .2s,box-shadow .2s}
          .btn:hover{transform:translateY(-2px);box-shadow:0 8px 20px rgba(225,48,108,0.4)}
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon">🎉</div>
          <h1>Connected!</h1>
          <div class="username">@${profileData.username || "your account"}</div>
          <p>Your Instagram account is now connected. Your feed will automatically display on your website.</p>
          <a href="${WEBFLOW_URL || "/"}" class="btn">Go to Website</a>
        </div>
        <script>
          if(window.opener){window.opener.postMessage('instagram_connected','*');setTimeout(()=>window.close(),3000)}
        </script>
      </body>
      </html>
    `);
  } catch (error) {
    console.error("OAuth error:", error);
    res.status(500).send(`
      <!DOCTYPE html>
      <html>
      <head><title>Error</title>
        <style>
          body{font-family:-apple-system,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f5f5f5}
          .card{background:#fff;padding:48px;border-radius:16px;text-align:center;box-shadow:0 4px 24px rgba(0,0,0,0.1);max-width:400px}
          .icon{font-size:56px;margin-bottom:16px}
          h1{margin:0 0 8px;color:#262626}
          p{color:#8e8e8e;margin:0 0 16px}
          code{background:#f5f5f5;padding:8px 12px;border-radius:6px;font-size:12px;color:#e74c3c;display:block;margin-bottom:24px}
          a{color:#E1306C;text-decoration:none;font-weight:600}
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon">⚠️</div>
          <h1>Something went wrong</h1>
          <p>Error details:</p>
          <code>${error.message}</code>
          <a href="/auth">Try Again</a>
        </div>
      </body>
      </html>
    `);
  }
});

// Get Instagram feed
app.get("/feed", async (req, res) => {
  try {
    const data = await getStoredData();
    const token = data.instagram_token;

    if (!token) {
      return res.status(401).json({
        error: "Not connected",
        needsAuth: true,
        authUrl: `${req.protocol}://${req.get("host")}/auth`,
      });
    }

    // Fetch feed from Instagram
    const feedRes = await fetch(
      `https://graph.instagram.com/me/media?` +
        `fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp&` +
        `limit=12&access_token=${token}`,
    );
    const feedData = await feedRes.json();

    // Check for token errors
    if (feedData.error) {
      if (feedData.error.code === 190) {
        return res.status(401).json({
          error: "Token expired",
          needsAuth: true,
          authUrl: `${req.protocol}://${req.get("host")}/auth`,
        });
      }
      throw new Error(feedData.error.message);
    }

    // Fetch profile
    const profileRes = await fetch(
      `https://graph.instagram.com/me?` +
        `fields=id,username,account_type,media_count&access_token=${token}`,
    );
    const profileData = await profileRes.json();

    res.json({
      success: true,
      profile: profileData,
      feed: feedData,
      cached_username: data.instagram_username,
    });
  } catch (error) {
    console.error("Feed error:", error);
    res.status(500).json({ error: error.message });
  }
});

// Refresh token (called by Zapier every 50 days)
app.get("/refresh", async (req, res) => {
  try {
    const data = await getStoredData();
    const token = data.instagram_token;

    if (!token) {
      return res.status(400).json({ error: "No token to refresh" });
    }

    const refreshRes = await fetch(
      `https://graph.instagram.com/refresh_access_token?` +
        `grant_type=ig_refresh_token&access_token=${token}`,
    );
    const refreshData = await refreshRes.json();

    if (!refreshData.access_token) {
      throw new Error(refreshData.error?.message || "Refresh failed");
    }

    // Update storage with new token
    await saveData({
      ...data,
      instagram_token: refreshData.access_token,
      expires_in: refreshData.expires_in,
      refreshed_at: new Date().toISOString(),
      expires_at: new Date(
        Date.now() + refreshData.expires_in * 1000,
      ).toISOString(),
    });

    res.json({
      success: true,
      message: "Token refreshed successfully",
      expires_in_days: Math.round(refreshData.expires_in / 86400),
    });
  } catch (error) {
    console.error("Refresh error:", error);
    res.status(500).json({ error: error.message });
  }
});

// Check connection status
app.get("/status", async (req, res) => {
  try {
    const data = await getStoredData();

    if (!data.instagram_token) {
      return res.json({
        connected: false,
        authUrl: `${req.protocol}://${req.get("host")}/auth`,
      });
    }

    // Quick verification
    const verifyRes = await fetch(
      `https://graph.instagram.com/me?fields=id,username&access_token=${data.instagram_token}`,
    );
    const verifyData = await verifyRes.json();

    if (verifyData.error) {
      return res.json({
        connected: false,
        error: "Token invalid",
        authUrl: `${req.protocol}://${req.get("host")}/auth`,
      });
    }

    res.json({
      connected: true,
      username: verifyData.username,
      connected_at: data.connected_at,
      expires_at: data.expires_at,
    });
  } catch (error) {
    res.json({ connected: false, error: error.message });
  }
});

// Start server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Instagram OAuth Server running on port ${PORT}`);
  console.log(`📍 Endpoints: /, /auth, /callback, /feed, /refresh, /status`);
});
