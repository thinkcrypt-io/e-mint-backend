/** A save refused by a unique index (Mongo E11000): which field, as words the panel can show. */
export const duplicateMessage = (error: any): string | null => {
	if (error?.code !== 11000 && !/E11000/.test(error?.message || '')) return null;
	const key = Object.keys(error?.keyValue || error?.keyPattern || {}).find(k => k !== '_model' && k !== '_id');
	if (!key) return 'A record with this value already exists';
	const label = key.split('.').pop()!.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
	return `${label.charAt(0).toUpperCase()}${label.slice(1).toLowerCase()} already exists`;
};

const getErrorMessage = (error: any) => {
	console.log(error.message);
	return duplicateMessage(error) || error.message;
};

export default getErrorMessage;
