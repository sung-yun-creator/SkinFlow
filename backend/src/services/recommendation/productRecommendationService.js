const recommendationRepository = require('../../repositories/recommendationRepository');
const { toNumber } = require('../../utils/number');
const {
    formatMetricScoreText,
    normalizeFocusMetric,
} = require('./recommendationMetricUtils');

const OLIVE_YOUNG_SEARCH_BASE_URL = 'https://www.oliveyoung.co.kr/store/search/getSearchMain.do?query=';

// 제품 추천 후보 생성, 기존 저장 결과 재사용, 올리브영 검색 URL 보강을 담당합니다.
function oliveYoungSearchUrl(keyword) {
    return `${OLIVE_YOUNG_SEARCH_BASE_URL}${encodeURIComponent(keyword)}`;
}

function isOliveYoungSearchUrl(url) {
    return typeof url === 'string' && url.includes('/store/search/getSearchMain.do');
}

function groupProducts(productRows) {
    const productMap = new Map();

    productRows.forEach((row) => {
        if (!productMap.has(row.product_id)) {
            productMap.set(row.product_id, {
                product_id: row.product_id,
                brand_name: row.brand_name,
                product_name: row.product_name,
                product_type: row.product_type,
                price_amount: toNumber(row.price_amount),
                product_url: row.product_url,
                description: row.product_description,
                product_img: row.product_img,
                ingredients: [],
            });
        }

        if (row.ingredient_id) {
            productMap.get(row.product_id).ingredients.push({
                ingredient_id: row.ingredient_id,
                ingredient_name: row.ingredient_name,
                ingredient_type: row.ingredient_type,
                ingredient_pct: toNumber(row.ingredient_pct),
                description: row.ingredient_description,
            });
        }
    });

    return [...productMap.values()];
}

function sortMatchedIngredientsByProductFit(matchedIngredients) {
    return [...matchedIngredients].sort((left, right) => (
        (right.productIngredientRank || 0) - (left.productIngredientRank || 0)
        || (left.priority || 999) - (right.priority || 999)
        || right.match - left.match
        || left.id - right.id
    ));
}

function getIngredientKey(ingredient) {
    return ingredient?.id ? `id:${ingredient.id}` : `name:${ingredient?.name || ''}`;
}

function getIngredientDisplayKey(ingredient) {
    return String(ingredient?.name || '').trim().toLowerCase();
}

function pickProductLinkIngredient(matchedIngredients, usedIngredientKeys = new Set()) {
    const sortedIngredients = sortMatchedIngredientsByProductFit(matchedIngredients);

    return sortedIngredients.find((ingredient) => !usedIngredientKeys.has(getIngredientKey(ingredient)))
        || sortedIngredients[0]
        || null;
}

function findMatchedIngredient(product, recommendation) {
    return product.matchedIngredients.find((ingredient) => (
        recommendation.id
            ? ingredient.id === recommendation.id
            : ingredient.name === recommendation.name
    )) || null;
}

function sortProductCandidatesForIngredient(candidates) {
    return [...candidates].sort((left, right) => (
        (right.selectedIngredient.productIngredientRank || 0) - (left.selectedIngredient.productIngredientRank || 0)
        || right.selectedIngredient.match - left.selectedIngredient.match
        || (left.selectedIngredient.priority || 999) - (right.selectedIngredient.priority || 999)
        || left.id - right.id
    ));
}

function selectProductsByRecommendedIngredient(products, ingredientRecommendations, limit = 3) {
    const selectedProducts = [];
    const usedProductIds = new Set();
    const usedIngredientNames = new Set();

    for (const recommendation of ingredientRecommendations) {
        if (selectedProducts.length >= limit) {
            break;
        }

        const ingredientDisplayKey = getIngredientDisplayKey(recommendation);

        if (ingredientDisplayKey && usedIngredientNames.has(ingredientDisplayKey)) {
            continue;
        }

        const candidates = products
            .filter((product) => !usedProductIds.has(product.id))
            .map((product) => {
                const selectedIngredient = findMatchedIngredient(product, recommendation);

                return selectedIngredient
                    ? { ...product, selectedIngredient }
                    : null;
            })
            .filter(Boolean);
        const selectedProduct = sortProductCandidatesForIngredient(candidates)[0];

        if (!selectedProduct) {
            continue;
        }

        usedProductIds.add(selectedProduct.id);
        if (ingredientDisplayKey) {
            usedIngredientNames.add(ingredientDisplayKey);
        }
        selectedProducts.push({
            ...selectedProduct,
            match: selectedProduct.selectedIngredient.match,
            matchedIngredients: [selectedProduct.selectedIngredient],
            linkIngredients: [selectedProduct.selectedIngredient],
            card: {
                ...selectedProduct.card,
                match: selectedProduct.selectedIngredient.match,
                matchedIngredients: [toPublicMatchedIngredient(selectedProduct.selectedIngredient)],
            },
        });
    }

    return selectedProducts.map(({ selectedIngredient, ...product }, index) => ({
        ...product,
        rank: index + 1,
    }));
}

function toPublicMatchedIngredient(ingredient) {
    if (!ingredient) {
        return null;
    }

    return {
        id: ingredient.id,
        name: ingredient.name,
        match: ingredient.match,
        tags: ingredient.tags,
        referenceBasis: ingredient.referenceBasis || null,
    };
}

function getProductDisplayMatch(product, displayedMatchedIngredient) {
    return toNumber(displayedMatchedIngredient?.match)
        ?? toNumber(product.match)
        ?? 0;
}

function buildProductRecommendationReason(product, displayedMatchedIngredient) {
    if (!displayedMatchedIngredient) {
        return '등록된 제품 DB를 기준으로 추천된 제품입니다.';
    }

    const basis = displayedMatchedIngredient.referenceBasis;
    const metricText = basis?.metricName
        ? `${basis.metricName}${formatMetricScoreText(basis.metricScore)}`
        : '최근 분석 결과';

    return `${metricText} 기준으로 추천된 ${displayedMatchedIngredient.name} 성분과 연결되는 제품입니다.`;
}

function buildProductReferenceBasis(product, displayedMatchedIngredient, productLinkType) {
    return {
        productSource: 'LOCAL_DB',
        productId: product.id,
        productName: product.productName,
        productLinkType,
        matchedIngredient: displayedMatchedIngredient
            ? {
                id: displayedMatchedIngredient.id,
                name: displayedMatchedIngredient.name,
                match: displayedMatchedIngredient.match,
            }
            : null,
        ingredientReference: displayedMatchedIngredient?.referenceBasis || null,
    };
}

function applyProductSearchUrls(products) {
    // 상세 URL이 DB에 있으면 그대로 사용하고, 없으면 검색 URL을 별도 필드로 내려줍니다.
    const usedIngredientKeys = new Set();

    return products.map((product) => {
        const linkCandidates = product.linkIngredients || product.matchedIngredients || [];
        const linkIngredient = pickProductLinkIngredient(linkCandidates, usedIngredientKeys);
        const hasDirectProductUrl = product.productUrl && !isOliveYoungSearchUrl(product.productUrl);
        const productUrl = hasDirectProductUrl ? product.productUrl : null;
        const productSearchUrl = product.productName
            ? oliveYoungSearchUrl(product.productName)
            : (linkIngredient?.name ? oliveYoungSearchUrl(linkIngredient.name) : null);
        const productLinkType = hasDirectProductUrl ? 'product_detail' : 'missing_product_detail';
        const linkKeyword = product.productName || linkIngredient?.name || null;

        if (linkIngredient) {
            usedIngredientKeys.add(getIngredientKey(linkIngredient));
        }

        const { linkIngredients, ...publicProduct } = product;
        const displayedMatchedIngredient = toPublicMatchedIngredient(linkIngredient);
        const displayedMatchedIngredients = displayedMatchedIngredient ? [displayedMatchedIngredient] : [];
        const displayMatch = getProductDisplayMatch(product, displayedMatchedIngredient);

        return {
            ...publicProduct,
            match: displayMatch,
            productUrl,
            productSearchUrl,
            productLinkType,
            linkKeyword,
            matchedIngredients: displayedMatchedIngredients,
            linkIngredient: displayedMatchedIngredient,
            recommendationReason: buildProductRecommendationReason(product, displayedMatchedIngredient),
            referenceBasis: buildProductReferenceBasis(product, displayedMatchedIngredient, productLinkType),
            card: {
                ...product.card,
                match: displayMatch,
                productUrl,
                productSearchUrl,
                productLinkType,
                linkKeyword,
                matchedIngredients: displayedMatchedIngredients,
                recommendationReason: buildProductRecommendationReason(product, displayedMatchedIngredient),
            },
        };
    });
}

function buildStoredProductRecommendations(productRows, ingredientRecommendations) {
    const recommendedIngredients = new Map(
        ingredientRecommendations
            .filter((ingredient) => ingredient.id)
            .map((ingredient) => [ingredient.id, ingredient]),
    );

    const products = groupProducts(productRows)
        .map((product) => {
            const sourceRows = productRows.filter((row) => row.product_id === product.product_id);
            const source = sourceRows[0] || {};
            const matchedIngredients = product.ingredients
                .map((ingredient) => {
                    const recommendation = recommendedIngredients.get(ingredient.ingredient_id);

                    if (!recommendation) {
                        return null;
                    }

                    return {
                        id: ingredient.ingredient_id,
                        name: ingredient.ingredient_name,
                        match: recommendation.match,
                        tags: recommendation.tags,
                        priority: recommendation.priority,
                        referenceBasis: recommendation.referenceBasis,
                        productIngredientRank: toNumber(ingredient.ingredient_pct) || 0,
                    };
                })
                .filter(Boolean)
                .sort((left, right) => right.match - left.match || left.id - right.id);
            const tags = [...new Set(matchedIngredients.flatMap((ingredient) => ingredient.tags || []))].slice(0, 4);
            const match = toNumber(source.match_score) || 0;
            const rank = toNumber(source.rank_no) || null;

            return {
                id: product.product_id,
                brandName: product.brand_name,
                productName: product.product_name,
                productType: product.product_type,
                priceAmount: product.price_amount,
                productUrl: product.product_url,
                imageUrl: product.product_img,
                description: product.description,
                match,
                matchedIngredients,
                linkIngredients: matchedIngredients,
                tags,
                rank,
                card: {
                    brandName: product.brand_name,
                    name: product.product_name,
                    description: product.description,
                    match,
                    tags,
                    productUrl: product.product_url,
                    imageUrl: product.product_img,
                },
            };
        })
        .sort((left, right) => (left.rank || 999) - (right.rank || 999) || right.match - left.match || left.id - right.id)
        .map((product, index) => ({
            ...product,
            rank: product.rank || index + 1,
        }))
        .map((product) => ({
            ...product,
            linkIngredients: sortMatchedIngredientsByProductFit(product.linkIngredients),
        }));

    return applyProductSearchUrls(products);
}

function buildProductRecommendations(productRows, ingredientRecommendations) {
    const recommendedIngredients = new Map(
        ingredientRecommendations
            .filter((ingredient) => ingredient.id)
            .map((ingredient) => [ingredient.id, ingredient]),
    );

    const products = groupProducts(productRows)
        .map((product) => {
            const ingredientRanks = product.ingredients
                .map((ingredient) => toNumber(ingredient.ingredient_pct))
                .filter((rank) => rank !== null);
            const primaryIngredientRank = ingredientRanks.length > 0
                ? Math.max(...ingredientRanks)
                : null;
            const matchedIngredients = product.ingredients
                .map((ingredient) => {
                    const recommendation = recommendedIngredients.get(ingredient.ingredient_id);

                    if (!recommendation) {
                        return null;
                    }

                    return {
                        id: ingredient.ingredient_id,
                        name: ingredient.ingredient_name,
                        match: recommendation.match,
                        tags: recommendation.tags,
                        priority: recommendation.priority,
                        referenceBasis: recommendation.referenceBasis,
                        productIngredientRank: toNumber(ingredient.ingredient_pct) || 0,
                    };
                })
                .filter(Boolean);

            if (matchedIngredients.length === 0) {
                return null;
            }

            const primaryMatchedIngredients = primaryIngredientRank === null
                ? matchedIngredients
                : matchedIngredients.filter((ingredient) => ingredient.productIngredientRank === primaryIngredientRank);
            const matchIngredients = primaryMatchedIngredients.length > 0
                ? primaryMatchedIngredients
                : matchedIngredients;
            const match = Math.round(
                matchIngredients.reduce((sum, ingredient) => sum + ingredient.match, 0)
                / matchIngredients.length,
            );
            const sortedMatchedIngredients = sortMatchedIngredientsByProductFit(matchedIngredients);
            const tags = [...new Set(sortedMatchedIngredients.flatMap((ingredient) => ingredient.tags || []))].slice(0, 4);

            return {
                id: product.product_id,
                brandName: product.brand_name,
                productName: product.product_name,
                productType: product.product_type,
                priceAmount: product.price_amount,
                productUrl: product.product_url,
                imageUrl: product.product_img,
                description: product.description,
                match,
                matchedIngredients: sortedMatchedIngredients,
                linkIngredients: sortedMatchedIngredients,
                tags,
                card: {
                    brandName: product.brand_name,
                    name: product.product_name,
                    description: product.description,
                    match,
                    tags,
                    productUrl: product.product_url,
                    imageUrl: product.product_img,
                },
            };
        })
        .filter(Boolean)
        .sort((left, right) => right.match - left.match || left.id - right.id);

    return applyProductSearchUrls(selectProductsByRecommendedIngredient(products, ingredientRecommendations));
}

async function buildProductRecommendationResult(ingredientResult, options = {}) {
    const requestedFocusMetricCode = normalizeFocusMetric(options.focus);
    const analysisId = ingredientResult.summary.analysisId || null;
    const isManualFocus = Boolean(requestedFocusMetricCode);
    let productSource = 'empty_database';
    let products = [];

    if (analysisId && !isManualFocus) {
        const storedProductRows = await recommendationRepository.findProductRecommendationsByAnalysisId(analysisId);

        if (storedProductRows.length > 0) {
            productSource = 'stored';
            products = buildStoredProductRecommendations(storedProductRows, ingredientResult.ingredients);
        }
    }

    const productRows = await recommendationRepository.findActiveProductsWithIngredients();
    const rebuiltProducts = buildProductRecommendations(productRows, ingredientResult.ingredients);

    if (rebuiltProducts.length > 0) {
        products = rebuiltProducts;
        productSource = productSource === 'stored' ? 'database_refreshed' : 'database';
    }

    if (products.length === 0) {
        productSource = productRows.length > 0 ? productSource : 'empty_database';
    } else if (analysisId && !isManualFocus && productSource === 'database') {
            const storedProductRows = await recommendationRepository.createProductRecommendationsForAnalysis(
                analysisId,
                products,
            );

            if (storedProductRows.length > 0) {
                productSource = 'created';
                products = buildStoredProductRecommendations(storedProductRows, ingredientResult.ingredients);
            }
    }

    return {
        source: ingredientResult.source,
        summary: {
            ...ingredientResult.summary,
            recommendationCount: products.length,
            ingredientRecommendationCount: ingredientResult.ingredients.length,
            productSource,
            recommendationMode: isManualFocus ? 'manual' : ingredientResult.summary.recommendationMode,
            selectedMetricCode: ingredientResult.summary.selectedMetricCode,
            selectedMetricName: ingredientResult.summary.selectedMetricName,
            message: productSource !== 'empty_database'
                ? ingredientResult.summary.message
                : '등록된 제품 데이터가 아직 없습니다.',
        },
        products,
    };
}

module.exports = {
    buildProductRecommendationResult,
    buildProductRecommendations,
    buildStoredProductRecommendations,
};
