/* Every practice the dashboard tracks. All use the same accounts and the same database.
   Listed in course order: the dashboard groups them by session in this order.
   kind: what the practice is called on the dashboard (each practice keeps its own name and style). */
window.ESCAPE_ROOMS = [
  { id: 'voice-agent', title: 'The Recording Studio', kind: 'Escape room', session: 'Building a Voice Agent', content: '../rooms/voice-agent/content.js' },
  { id: 'classroom-quiz-a', title: 'Classroom Quiz A · Mixtape Lab', kind: 'Classroom quiz', session: 'Building a Voice Agent', content: '../classroom/quiz-a/dashboard-content.js' },
  { id: 'classroom-quiz-b', title: 'Classroom Quiz B · Live Broadcast', kind: 'Classroom quiz', session: 'Building a Voice Agent', content: '../classroom/quiz-b/dashboard-content.js' },
  { id: 'coding-agent-cli', title: 'Lost in Orbit', kind: 'Escape room', session: 'Building Coding Agent Part 3', content: '../rooms/coding-agent-cli/content.js' }
];
/* coding practice (coding-practice/<id>/ · database/add-coding-practice.sql) */
window.CODING_PRACTICES = [
  { id: 'voice-agent', title: 'Voice agent coding', kind: 'Coding practice', session: 'Building a Voice Agent', questions: 3 }
];
/* module quizzes (module-quizzes/<quiz>/ · database/add-module-quiz.sql) */
window.MODULE_QUIZZES = [
  { id: 'module-quiz-langgraph-league', title: 'LangGraph League', kind: 'Module quiz', session: 'Module quiz · LangGraph' }
];
