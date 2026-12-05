const express = require('express');
const config = require('../../config/env');
const { requireAuth } = require('../../middleware/auth');
const {
  CHATBOT_IDENTITY,
  SUGGESTED_QUESTIONS_BY_ROLE,
  generateCivicAssistReply,
} = require('./civicAssistService');

const router = express.Router();

router.get('/status', requireAuth, (req, res) => {
  const role = req.user.role;
  const aiAvailable = Boolean(config.chatbot.geminiApiKey);
  res.json({
    assistantName: CHATBOT_IDENTITY.name,
    tagline: CHATBOT_IDENTITY.tagline,
    welcomeMessage: CHATBOT_IDENTITY.welcomeMessage,
    role,
    aiAvailable,
    mode: aiAvailable ? 'gemini' : 'fallback',
    modelName: config.chatbot.geminiModel,
    suggestedQuestions: SUGGESTED_QUESTIONS_BY_ROLE[role] || SUGGESTED_QUESTIONS_BY_ROLE.citizen,
  });
});

router.post('/message', requireAuth, async (req, res) => {
  try {
    const result = await generateCivicAssistReply({
      user: req.user,
      question: req.body?.question,
      history: req.body?.history,
      language: req.body?.language,
    });
    res.json(result);
  } catch (err) {
    const code = err.statusCode || 500;
    const safeError = String(err.message || 'Could not process chatbot request.')
      .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED]');
    res.status(code).json({ error: safeError });
  }
});

module.exports = router;
