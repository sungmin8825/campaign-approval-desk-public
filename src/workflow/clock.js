// 업무 시계 (Task 8 에서 기한 규칙을 테스트와 함께 채운다)
function advanceClock(state, to) {
  state.bizDate = to;
}

module.exports = { advanceClock };
