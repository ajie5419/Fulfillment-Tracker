export const DIRECTORY_PAGE_SIZE = 12
export const DELIVERY_HORIZON_DAYS = 14
export const DIRECTORY_SEARCH_LIMIT = 120
export const DELIVERY_FILTERS = ['all', 'late', 'risk', 'soon'] as const
export type DeliveryFilter = typeof DELIVERY_FILTERS[number]
