const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, "data");
const CSV_PATH = path.join(DATA_DIR, "responses.csv");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";

    req.on("data", (chunk) => {
      body += chunk;

      if (body.length > 100_000) {
        reject(new Error("Submission is too large."));
        req.destroy();
      }
    });

    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("Invalid request body."));
      }
    });

    req.on("error", reject);
  });
}

function csvEscape(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function ensureCsvFile() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  if (!fs.existsSync(CSV_PATH)) {
    const headers = [
      "submitted_at",
      "response",
      "email",
      "mobile",
      "topics",
      "name",
      "role",
      "consent",
      "thank_you_channel",
    ];
    fs.writeFileSync(CSV_PATH, `${headers.map(csvEscape).join(",")}\n`);
  }
}

function normalizeSubmission(payload) {
  const submission = {
    response: String(payload.response || "").trim(),
    email: String(payload.email || "").trim(),
    mobile: String(payload.mobile || "").trim(),
    topics: Array.isArray(payload.topics)
      ? payload.topics.map((topic) => String(topic).trim()).filter(Boolean)
      : [],
    name: String(payload.name || "").trim(),
    role: String(payload.role || "").trim(),
    consent: payload.consent === true,
  };

  if (!submission.response) {
    throw new Error("Please share your response.");
  }

  if (!submission.email && !submission.mobile) {
    throw new Error("Please provide either an email address or mobile number.");
  }

  if (!submission.consent) {
    throw new Error("Please accept updates before submitting.");
  }

  submission.submittedAt = new Date().toISOString();
  submission.thankYouChannel = submission.email ? "email" : "mobile";

  return submission;
}

function appendSubmission(submission) {
  ensureCsvFile();

  const row = [
    submission.submittedAt,
    submission.response,
    submission.email,
    submission.mobile,
    submission.topics.join("; "),
    submission.name,
    submission.role,
    submission.consent ? "yes" : "no",
    submission.thankYouChannel,
  ];

  fs.appendFileSync(CSV_PATH, `${row.map(csvEscape).join(",")}\n`);
}

function sendThankYou(submission) {
  // Wire this function to an email or SMS provider when credentials are ready.
  const target =
    submission.thankYouChannel === "email"
      ? submission.email
      : submission.mobile;

  console.log(
    `Thank-you message queued for ${submission.thankYouChannel}: ${target}`,
  );
}

function serveStatic(req, res) {
  const requestedPath = req.url === "/" ? "/index.html" : req.url;
  const safePath = path.normalize(decodeURIComponent(requestedPath)).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(ROOT_DIR, safePath);

  if (!filePath.startsWith(ROOT_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const extension = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
    });
    res.end(content);
  });
}

async function handleSubmit(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  try {
    const payload = await readJsonBody(req);
    const submission = normalizeSubmission(payload);
    appendSubmission(submission);
    sendThankYou(submission);

    sendJson(res, 200, {
      message:
        submission.thankYouChannel === "email"
          ? "Thank you. Your response was saved and a thank-you email will be sent."
          : "Thank you. Your response was saved and a thank-you message will be sent to your mobile number.",
    });
  } catch (error) {
    sendJson(res, 400, { error: error.message });
  }
}

const server = http.createServer((req, res) => {
  if (req.url === "/api/submit") {
    handleSubmit(req, res);
    return;
  }

  serveStatic(req, res);
});

server.listen(PORT, () => {
  ensureCsvFile();
  console.log(`Website running at http://localhost:${PORT}`);
  console.log(`Responses will be saved to ${CSV_PATH}`);
});
