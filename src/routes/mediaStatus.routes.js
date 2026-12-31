const router = require('express').Router();
router.head('/:id/:version', require('../controllers/playback.controller').mediaStatus);
module.exports = router;
