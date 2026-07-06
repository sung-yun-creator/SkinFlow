const {
    DIET_CHECK_REFERENCES,
    DIET_GUIDE_REFERENCES,
    DIET_QUESTION_REFERENCES,
    DIET_ROUTINE_REFERENCES,
} = require('../../constants/dietGuideReference');
const { findScoreGradeByScore } = require('../../constants/analysisReference');
const { toNumber } = require('../../utils/number');
const {
    formatMetricScoreText,
    getConcernMetrics,
    getMetricMeta,
    getScoreBand,
    uniqueByMetricCode,
} = require('./recommendationMetricUtils');

const MAX_DIET_GUIDE_COUNT = 3;

const DIET_GRADE_PROFILES = {
    A: {
        label: 'A등급 유지 관리',
        summaryReason: '피부 컨디션이 매우 좋은 편이라 현재 루틴을 무리 없이 유지하는 식습관을 제안합니다.',
        guideReasonSuffix: 'A등급에서는 강한 제한보다 좋은 식습관을 꾸준히 이어가는 방향이 적절합니다.',
        checkTitle: '좋은 루틴 그대로 이어가기',
        checkDescription: '현재 컨디션을 유지하도록 물, 채소, 단백질 중 이미 잘 맞는 습관을 오늘도 이어갑니다.',
    },
    B: {
        label: 'B등급 균형 관리',
        summaryReason: '피부 컨디션이 좋은 편이라 유지 루틴에 작은 보완을 더하는 식습관을 제안합니다.',
        guideReasonSuffix: 'B등급에서는 큰 제한보다 부족한 영양을 하나 보완해 좋은 흐름을 유지하는 쪽이 좋습니다.',
        checkTitle: '부족한 영양 하나 더하기',
        checkDescription: '좋은 상태를 유지하면서 단백질, 채소, 수분 중 오늘 부족했던 항목을 하나 보완합니다.',
    },
    C: {
        label: 'C등급 개선 보조',
        summaryReason: '보통 수준으로 일부 관리가 필요한 구간이라 부족한 지표를 보완하는 식습관을 제안합니다.',
        guideReasonSuffix: 'C등급에서는 수분, 단백질, 항산화 식품을 함께 보완하고 반복되는 간식 습관을 확인하는 편이 좋습니다.',
        checkTitle: '반복 간식 한 번 줄이기',
        checkDescription: '보통 구간에서는 단 음료, 과자, 늦은 야식처럼 반복되는 습관을 오늘 한 번만 줄여봅니다.',
    },
    D: {
        label: 'D등급 집중 관리',
        summaryReason: '주의가 필요한 구간이라 오늘은 유지보다 회복 루틴을 우선해서 제안합니다.',
        guideReasonSuffix: 'D등급에서는 식단을 넓게 바꾸기보다 당 섭취와 야식처럼 흔들기 쉬운 습관을 먼저 줄이는 방향이 좋습니다.',
        checkTitle: '오늘 한 끼는 자극 적게 먹기',
        checkDescription: '주의 구간에서는 단 음료, 늦은 야식, 기름진 간식 중 하나만 줄여도 관리 시작점이 됩니다.',
    },
    E: {
        label: 'E등급 집중 관리',
        summaryReason: '집중 관리가 필요한 구간이라 피부 컨디션을 흔드는 식습관을 먼저 줄이는 방향으로 제안합니다.',
        guideReasonSuffix: 'E등급에서는 당 섭취, 늦은 야식, 기름진 간식처럼 반복되는 부담 요인을 우선 줄이는 편이 좋습니다.',
        checkTitle: '부담 습관 하나 먼저 줄이기',
        checkDescription: '집중 관리 구간에서는 오늘 가장 자주 반복된 단 음료, 야식, 기름진 간식 중 하나를 먼저 줄입니다.',
    },
    default: {
        label: '집중 관리',
        summaryReason: '종합 점수가 낮은 편이라 오늘은 유지보다 회복 루틴을 우선해서 제안합니다.',
        guideReasonSuffix: '오늘은 식단을 넓게 바꾸기보다 당 섭취와 야식처럼 흔들기 쉬운 습관을 먼저 줄이는 방향이 좋습니다.',
        checkTitle: '오늘 한 끼는 자극 적게 먹기',
        checkDescription: '점수가 낮은 이력에서는 단 음료, 늦은 야식, 기름진 간식 중 하나만 줄여도 관리 시작점이 됩니다.',
    },
};

function normalizeDietGradeCode(gradeName, totalScore) {
    const explicitCode = String(gradeName || '').trim().match(/[A-E]/i)?.[0]?.toUpperCase();

    if (explicitCode) {
        return explicitCode;
    }

    return findScoreGradeByScore(totalScore).code;
}

function buildDietScoreProfile(analysisContext) {
    const totalScore = toNumber(analysisContext?.analysis?.total_skin_score);
    const scoreBand = getScoreBand(totalScore);
    const gradeName = analysisContext?.analysis?.grade_name || null;
    const gradeCode = normalizeDietGradeCode(gradeName, totalScore);
    const profile = DIET_GRADE_PROFILES[gradeCode] || DIET_GRADE_PROFILES.default;
    const scoreText = totalScore !== null ? `종합 ${Math.round(totalScore)}점` : '종합 점수 확인 전';
    const gradeText = gradeName || `${gradeCode}등급`;

    return {
        ...profile,
        code: gradeCode,
        gradeCode,
        scoreBandCode: scoreBand.code,
        scoreBand: scoreBand.label,
        totalScore,
        gradeName,
        summaryReason: `${scoreText}, ${gradeText} 기준입니다. ${profile.summaryReason}`,
    };
}

// 식습관 가이드 응답 조립만 담당합니다. API 응답 필드는 기존 recommendationService 계약을 유지합니다.
function buildDietGuideReferenceBasis(analysisContext) {
    if (!analysisContext?.analysis) {
        return {
            source: 'default',
            message: '분석 이력이 없어 기본 식습관 가이드를 제공합니다.',
        };
    }

    const concernMetrics = getConcernMetrics(analysisContext.metrics || []);
    const focusMetric = concernMetrics[0] || null;

    return {
        source: 'latest_analysis',
        analysisId: analysisContext.analysis.skin_analysis_id,
        analyzedAt: analysisContext.analysis.analyzed_at || analysisContext.analysis.created_at || null,
        totalScore: toNumber(analysisContext.analysis.total_skin_score),
        grade: analysisContext.analysis.grade_name || null,
        scoreBand: buildDietScoreProfile(analysisContext).scoreBand,
        scoreBandCode: buildDietScoreProfile(analysisContext).scoreBandCode,
        focusMetric: focusMetric
            ? {
                code: focusMetric.code,
                name: focusMetric.name,
                score: focusMetric.score,
                grade: focusMetric.grade,
                scoreBand: getScoreBand(focusMetric.score).label,
            }
            : null,
    };
}

function toDietGuide(guide, index, analysisContext = null) {
    const title = guide.guide_title || guide.title;
    const reference = DIET_GUIDE_REFERENCES.find((item) => item.title === title);
    const priority = guide.priority || reference?.priority || `${index + 1}순위`;
    const referenceBasis = buildDietGuideReferenceBasis(analysisContext);
    const reason = guide.recommend_reason || guide.reason;

    return {
        id: guide.diet_guide_id || null,
        recommendationId: guide.analysis_recommendation_id || null,
        ingredientId: guide.ingredient_id || null,
        ingredientName: guide.ingredient_name || null,
        category: guide.diet_category || guide.category,
        title,
        content: guide.guide_content || guide.content,
        reason,
        recommendationReason: reason,
        referenceBasis,
        priority,
        createdAt: guide.created_at || null,
        card: {
            title,
            description: guide.guide_content || guide.content,
            tag: guide.diet_category || guide.category,
            priority,
            reason,
            referenceBasis,
        },
    };
}

function buildFallbackDietGuides() {
    return DIET_GUIDE_REFERENCES.map((guide, index) => toDietGuide(guide, index));
}

function buildDefaultDietGuideResponse() {
    return {
        source: 'default',
        summary: {
            analysisId: null,
            analyzedAt: null,
            totalScore: null,
            guideSource: 'fallback',
            guideCount: DIET_GUIDE_REFERENCES.length,
            message: '분석 이력이 없어 기본 식습관 가이드를 제공합니다.',
        },
        guides: buildFallbackDietGuides(),
        routines: DIET_ROUTINE_REFERENCES,
        checks: DIET_CHECK_REFERENCES,
    };
}

function getMetricQuestionReference(metric) {
    const scoreBand = getScoreBand(metric?.score);
    const metricReferences = DIET_QUESTION_REFERENCES[metric?.code] || {};

    return {
        reference: metricReferences[scoreBand.code] || metricReferences.default || null,
        scoreBand,
    };
}

function formatIngredientNames(ingredients, metricCode, limit = 2) {
    const names = ingredients
        .filter((ingredient) => !metricCode || ingredient.metricCode === metricCode)
        .map((ingredient) => ingredient.name)
        .filter(Boolean);

    return [...new Set(names)].slice(0, limit);
}

function buildDietReason(reference, metric, scoreBand, ingredientNames, analysisContext = null) {
    const metricName = metric?.name || getMetricMeta(metric?.code).name;
    const scoreProfile = buildDietScoreProfile(analysisContext);
    const scoreText = metric?.score !== null && metric?.score !== undefined
        ? `${Math.round(metric.score)}점`
        : '점수 확인 전';
    const ingredientText = ingredientNames.length > 0
        ? ` 맞춤추천 성분(${ingredientNames.join(', ')})과도 함께 확인할 수 있습니다.`
        : '';

    return `${metricName} ${scoreText} ${scoreBand.label} 기준입니다. ${reference.reason} ${scoreProfile.guideReasonSuffix}${ingredientText}`;
}

function toPersonalizedDietGuide(reference, metric, index, ingredients = [], analysisContext = null) {
    const { scoreBand } = getMetricQuestionReference(metric);
    const ingredientNames = formatIngredientNames(ingredients, metric?.code);
    const metricName = metric?.name || getMetricMeta(metric?.code).name;

    return toDietGuide(
        {
            ...reference,
            reason: buildDietReason(reference, metric, scoreBand, ingredientNames, analysisContext),
            priority: `${metricName} ${scoreBand.label}`,
            ingredient_name: ingredientNames[0] || null,
        },
        index,
        analysisContext,
    );
}

function buildPersonalizedDietGuides(analysisContext, ingredients = []) {
    if (!analysisContext?.analysis) {
        return buildFallbackDietGuides();
    }

    const concernMetrics = uniqueByMetricCode(getConcernMetrics(analysisContext.metrics || []));
    const metricGuides = concernMetrics
        .map((metric, index) => {
            const { reference } = getMetricQuestionReference(metric);

            return reference
                ? toPersonalizedDietGuide(reference, metric, index, ingredients, analysisContext)
                : null;
        })
        .filter(Boolean);
    const commonGuides = [
        DIET_QUESTION_REFERENCES.hydration,
        DIET_QUESTION_REFERENCES.trigger,
    ].map((reference, index) => toDietGuide(reference, metricGuides.length + index, analysisContext));

    return [...metricGuides, ...commonGuides].slice(0, MAX_DIET_GUIDE_COUNT);
}

function buildPersonalizedDietRoutines(analysisContext) {
    if (!analysisContext?.analysis) {
        return DIET_ROUTINE_REFERENCES;
    }

    const concernMetrics = uniqueByMetricCode(getConcernMetrics(analysisContext.metrics || []));
    const focusMetric = concernMetrics[0] || null;
    const secondMetric = concernMetrics[1] || null;
    const focusMeta = getMetricMeta(focusMetric?.code);
    const scoreProfile = buildDietScoreProfile(analysisContext);
    const isWrinkleFocus = focusMetric?.code === 'wrinkle';

    const routineTextByGrade = {
        A: {
            morning: isWrinkleFocus
                ? '아침에는 평소처럼 수분과 단백질을 가볍게 챙겨 현재 탄력 관리 흐름을 이어가세요.'
                : '아침에는 과일이나 채소를 가볍게 곁들여 현재 피부톤 관리 흐름을 유지해보세요.',
            lunch: '점심에는 과하게 제한하기보다 단백질, 채소, 탄수화물이 한 접시에 들어오게 균형을 맞춰보세요.',
            evening: '저녁에는 좋은 흐름을 깨기 쉬운 단 음료나 늦은 야식만 가볍게 줄여보세요.',
        },
        B: {
            morning: isWrinkleFocus
                ? '아침에는 물 한 잔과 삶은 달걀, 플레인 요거트처럼 부담 없는 단백질을 곁들여보세요.'
                : '아침에는 물 한 잔과 키위, 오렌지, 토마토처럼 산뜻한 과일이나 채소를 곁들여보세요.',
            lunch: '점심에는 지금 식사 흐름을 유지하되 채소나 단백질이 빠졌다면 하나만 더해보세요.',
            evening: '저녁에는 좋은 상태를 유지하도록 단 음료나 늦은 간식만 가볍게 조절해보세요.',
        },
        C: {
            morning: isWrinkleFocus
                ? '아침에는 물 한 잔과 단백질 식품을 챙기고, 달콤한 음료는 조금 줄여보세요.'
                : '아침에는 비타민 C 과일이나 채소를 하나 더하고, 달콤한 음료는 잠시 줄여보세요.',
            lunch: isWrinkleFocus
                ? '점심에는 닭가슴살 샐러드나 두부 덮밥처럼 단백질이 보이는 식사를 선택해보세요.'
                : '점심에는 파프리카, 브로콜리, 토마토처럼 색이 진한 채소를 식사에 하나 추가해보세요.',
            evening: '저녁에는 단 음료나 달콤한 간식을 잠시 쉬고, 늦은 야식도 조금 덜어내보세요.',
        },
        D: {
            morning: isWrinkleFocus
                ? '아침에는 단백질을 먼저 챙기고, 단 음료 대신 물이나 무가당 음료로 시작해보세요.'
                : '아침에는 비타민 C 과일이나 채소를 하나 더하고, 달콤한 음료는 잠시 줄여보세요.',
            lunch: isWrinkleFocus
                ? '점심에는 닭가슴살, 달걀, 두부처럼 단백질이 보이는 식사를 우선 골라보세요.'
                : '점심에는 파프리카, 브로콜리, 토마토처럼 색이 진한 채소를 식사에 하나 추가해보세요.',
            evening: '저녁에는 늦은 야식과 고당 간식을 쉬고, 가볍게 마무리하는 루틴을 우선해보세요.',
        },
        E: {
            morning: isWrinkleFocus
                ? '아침에는 단 음료를 피하고 달걀, 두부, 요거트처럼 부담 적은 단백질부터 챙겨보세요.'
                : '아침에는 단 음료를 쉬고 비타민 C 과일이나 채소를 한 가지 먼저 챙겨보세요.',
            lunch: isWrinkleFocus
                ? '점심에는 기름진 메뉴보다 단백질과 채소가 보이는 식사를 우선 선택해보세요.'
                : '점심에는 채소 색이 보이는 식사를 고르고, 튀김이나 고당 간식은 한 번 쉬어보세요.',
            evening: '저녁에는 늦은 야식, 단 음료, 기름진 간식 중 하나를 먼저 줄이는 데 집중해보세요.',
        },
        default: {
            morning: '아침에는 물 한 잔과 부담 없는 식사로 하루를 시작해보세요.',
            lunch: '점심에는 채소와 단백질이 함께 있는 식사를 골라보세요.',
            evening: '저녁에는 단 음료와 늦은 야식을 조금 줄여보세요.',
        },
    };
    const routineText = routineTextByGrade[scoreProfile.code] || routineTextByGrade.default;

    return [
        {
            time: '아침',
            text: routineText.morning,
            category: `${focusMeta.name} ${scoreProfile.label}`,
        },
        {
            time: '점심',
            text: routineText.lunch,
            category: '맞춤추천 연계',
        },
        {
            time: '저녁',
            text: routineText.evening,
            category: secondMetric?.name || scoreProfile.label,
        },
    ];
}

function buildPersonalizedDietChecks(analysisContext) {
    if (!analysisContext?.analysis) {
        return DIET_CHECK_REFERENCES;
    }

    const concernMetrics = uniqueByMetricCode(getConcernMetrics(analysisContext.metrics || []));
    const focusMetric = concernMetrics[0] || null;
    const secondMetric = concernMetrics[1] || null;
    const focusMeta = getMetricMeta(focusMetric?.code);
    const secondMeta = getMetricMeta(secondMetric?.code);
    const scoreProfile = buildDietScoreProfile(analysisContext);
    const focusLabel = focusMetric?.code === 'wrinkle'
        ? '단백질 식품 하나 챙기기'
        : '과일이나 채소 하나 챙기기';
    const secondLabel = secondMetric?.code === 'wrinkle'
        ? '물 자주 마시기'
        : '자외선 차단 함께 챙기기';
    const focusDescription = focusMetric?.code === 'wrinkle'
        ? '단백질, 비타민 C, 오메가-3 식품처럼 탄력 관리에 참고할 수 있는 식품을 오늘 식사에 하나 넣어봅니다.'
        : '비타민 C 과일이나 항산화 채소처럼 피부톤 관리에 참고할 수 있는 식품을 오늘 식사에 하나 포함합니다.';

    return [
        {
            title: scoreProfile.checkTitle,
            category: scoreProfile.label,
            description: scoreProfile.checkDescription,
        },
        {
            title: focusLabel,
            category: focusMeta.name,
            description: focusDescription,
        },
        {
            title: '오늘 먹은 간식 한 번 돌아보기',
            category: '맞춤추천',
            description: '단 음료, 과자, 패스트푸드처럼 자주 반복되는 간식이 있었는지 가볍게 확인합니다.',
        },
        {
            title: secondLabel,
            category: secondMeta.name,
            description: secondMetric?.code === 'wrinkle'
                ? '수분, 단백질, 수면 루틴을 함께 확인합니다.'
                : '자외선 차단, 항산화 식품, 피부 자극 최소화를 함께 확인합니다.',
        },
    ];
}

module.exports = {
    buildDietScoreProfile,
    buildDefaultDietGuideResponse,
    buildPersonalizedDietChecks,
    buildPersonalizedDietGuides,
    buildPersonalizedDietRoutines,
    toDietGuide,
};
