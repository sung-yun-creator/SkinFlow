// AI 응답의 의료적 단정 표현을 피부 관리 참고 문구로 완화합니다.
export function safeCareText(value) {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .replace(
      /((?:10대 이하|[2-5]0대|60대 이상)(?:\s+(?:남성|여성))?)\s*기준\s*피부\s*점수는\s*([^.]*)\./g,
      (_, profileLabel, scoreText) => {
        const cleanedScoreText = String(scoreText || "").trim();
        const normalizedScoreText = cleanedScoreText.endsWith("입니다")
          ? cleanedScoreText
          : `${cleanedScoreText}입니다`;

        return `현재 피부 점수는 ${normalizedScoreText}. (${profileLabel} 기준 참고)`;
      },
    )
    .replace(/(?:의학적|의료적)\s*판단/g, "피부 관리 참고 정보")
    .replace(/진단/g, "분석")
    .replace(/치료/g, "관리")
    .replace(/질환/g, "피부 상태")
    .replace(/확정/g, "확인");
}
