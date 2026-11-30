import mongoose, { type PipelineStage } from "mongoose";

/**
 * Shared filtering and money rules for the profit report.
 *
 * Both /api/admin/profit-report (grouped summary) and its /details drill-down
 * import from here so the two views can never disagree about which sales count
 * or how a refund is valued.
 */

/** Statuses that represent a sale that actually reached the books. */
export const SALE_STATUSES = ["approved", "cancelled", "refunded"];

export interface ProfitFilterInput {
    startDate?: string | null;
    endDate?: string | null;
    packageId?: string | null;
    agentCode?: string | null;
    branchId?: string | null;
    status?: string | null;
}

export function buildProfitMatch({
    startDate,
    endDate,
    packageId,
    agentCode,
    branchId,
    status,
}: ProfitFilterInput): Record<string, unknown> {
    const filter: Record<string, unknown> = {};

    // Cancelled and refunded sales stay in the result set: they are not counted
    // as sales, but their package cost still has to hit the bottom line.
    filter.status = status ? status : { $in: SALE_STATUSES };

    if (startDate || endDate) {
        const approvedAt: { $gte?: Date; $lte?: Date } = {};
        filter.approvedAt = approvedAt;
        if (startDate) approvedAt.$gte = new Date(startDate);
        if (endDate) {
            const end = new Date(endDate);
            // A bare YYYY-MM-DD parses to midnight, which would exclude that whole
            // day's sales; treat it as inclusive of the entire day.
            if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
                end.setHours(23, 59, 59, 999);
            }
            approvedAt.$lte = end;
        }
    }

    // packageId may list several ids (comma-separated): one name in the filter
    // can stand for both a Package and a CoveragePlan.
    const packageIds = splitPackageIds(packageId);
    if (packageIds.length === 1) filter.packageType = packageIds[0];
    else if (packageIds.length > 1) filter.packageType = { $in: packageIds };
    if (agentCode) filter.agentCode = agentCode;

    // $match inside an aggregation does not get Mongoose's schema casting, so an
    // ObjectId path has to be cast by hand or it silently matches nothing.
    if (branchId && mongoose.isValidObjectId(branchId)) {
        filter.branchId = new mongoose.Types.ObjectId(branchId);
    }

    return filter;
}

/** "id1,id2" -> ["id1", "id2"]; blanks dropped, at most 20 ids. */
export function splitPackageIds(packageId?: string | null): string[] {
    if (!packageId) return [];
    return packageId.split(",").map((id) => id.trim()).filter(Boolean).slice(0, 20);
}

export interface PackageFilterOption {
    /** Every package/plan id with this name, comma-separated (the filter's packageId). */
    _id: string;
    name: string;
}

/**
 * Options for the report's package filter. A sale's packageType is the id of
 * either a legacy Package or a CoveragePlan (new registrations store the
 * plan), and both often share a name such as "Accident Care". Listing only
 * Packages made the filter match none of the plan-based sales, so options are
 * grouped by name and carry every id behind it.
 */
export function buildPackageFilterOptions(items: { _id: unknown; name?: string | null }[]): PackageFilterOption[] {
    const byName = new Map<string, { name: string; ids: string[] }>();
    for (const item of items) {
        const name = (item.name ?? "").trim();
        if (!name) continue;
        const key = name.toLocaleLowerCase("th");
        const entry = byName.get(key) ?? { name, ids: [] };
        const id = String(item._id);
        if (!entry.ids.includes(id)) entry.ids.push(id);
        byName.set(key, entry);
    }
    return [...byName.values()]
        .sort((a, b) => a.name.localeCompare(b.name, "th"))
        .map(({ name, ids }) => ({ _id: ids.join(","), name }));
}

const IS_VOID = {
    $or: [{ $eq: ["$isCancelled", true] }, { $eq: ["$isRefunded", true] }],
};

/**
 * Derives the effective money columns for each sale.
 *
 * Cancelled/refunded sales are refunded in full and the agent's commission is
 * clawed back, so both go to zero. The package cost and any other expenses were
 * still incurred, which leaves those rows as a loss of exactly that amount.
 */
export const PROFIT_EFFECTIVE_STAGES: PipelineStage[] = [
    {
        $addFields: {
            isVoid: IS_VOID,
            effectivePackageCost: { $ifNull: ["$packageCost", 0] },
            effectiveOtherExpenses: { $ifNull: ["$otherExpenses", 0] },
            effectiveRevenue: { $cond: [IS_VOID, 0, { $ifNull: ["$salePrice", 0] }] },
            effectiveCommission: { $cond: [IS_VOID, 0, { $ifNull: ["$agentCommission", 0] }] },
        },
    },
    {
        $addFields: {
            effectiveTotalCost: {
                $add: [
                    "$effectivePackageCost",
                    "$effectiveCommission",
                    "$effectiveOtherExpenses",
                ],
            },
        },
    },
    {
        $addFields: {
            effectiveProfit: {
                $subtract: ["$effectiveRevenue", "$effectiveTotalCost"],
            },
        },
    },
];
