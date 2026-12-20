// Placeholder for POST /upload-url. Will return a presigned POST for a photo upload (built in M4).

// Returns 501 until the real logic is added. Input: API Gateway event. Output: HTTP response.
exports.handler = async () => ({
  statusCode: 501,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ error: 'Not implemented yet' }),
});
