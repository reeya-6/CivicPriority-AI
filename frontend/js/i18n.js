const DICT = {
  en: {
    nav_dashboard: 'Dashboard',
    nav_report: 'Report Issue (GeoVerify)',
    nav_my_reports: 'My Complaints',
    nav_nearby: 'Nearby Incidents',
    nav_offline: 'Offline Drafts',
    nav_tasks: 'Assigned Tasks',
    nav_task_map: 'Task Map & Navigation',
    nav_discovery: 'Field Discovery & Assets',
    nav_back_home: 'Back to Landing',
    nav_logout: 'Logout',
    geoverify_q: 'Where is the infrastructure problem located?',
    geoverify_near: 'Are you currently near the infrastructure problem?',
    submit_complaint: 'Submit Infrastructure Complaint',
    save_offline: 'Save Offline Draft',
    sync_now: 'Sync Pending Drafts',
    open_gmaps: 'Open in Google Maps',
    directions: 'Directions',
    insufficient_data: 'Insufficient data — physical inspection required',
  },
  kn: {
    nav_dashboard: 'ಡ್ಯಾಶ್‌ಬೋರ್ಡ್',
    nav_report: 'ಸಮಸ್ಯೆ ವರದಿ (GeoVerify)',
    nav_my_reports: 'ನನ್ನ ದೂರುಗಳು',
    nav_nearby: 'ಹತ್ತಿರದ ಘಟನೆಗಳು',
    nav_offline: 'ಆಫ್‌ಲೈನ್ ಕರಡುಗಳು',
    nav_tasks: 'ನಿಯೋಜಿತ ಕಾರ್ಯಗಳು',
    nav_task_map: 'ಕಾರ್ಯ ನಕ್ಷೆ ಮತ್ತು ಮಾರ್ಗ',
    nav_discovery: 'ಕ್ಷೇತ್ರ ಪತ್ತೆ ಮತ್ತು ಆಸ್ತಿಗಳು',
    nav_back_home: 'ಮುಖಪುಟಕ್ಕೆ ಹಿಂತಿರುಗಿ',
    nav_logout: 'ಲಾಗ್ ಔಟ್',
    geoverify_q: 'ಮೂಲಸೌಕರ್ಯ ಸಮಸ್ಯೆ ಎಲ್ಲಿ ಕಂಡುಬಂದಿದೆ?',
    geoverify_near: 'ನೀವು ಪ್ರಸ್ತುತ ಸಮಸ್ಯೆಯ ಸ್ಥಳದ ಹತ್ತಿರ ಇದ್ದೀರಾ?',
    submit_complaint: 'ಮೂಲಸೌಕರ್ಯ ದೂರು ಸಲ್ಲಿಸಿ',
    save_offline: 'ಆಫ್‌ಲೈನ್ ಕರಡು ಉಳಿಸಿ',
    sync_now: 'ಕರಡುಗಳನ್ನು ಸಿಂಕ್ ಮಾಡಿ',
    open_gmaps: 'Google Maps ನಲ್ಲಿ ತೆರೆಯಿರಿ',
    directions: 'ದಿಕ್ಕುಗಳು',
    insufficient_data: 'ಸಾಕಷ್ಟು ಮಾಹಿತಿ ಇಲ್ಲ — ಭೌತಿಕ ಪರಿಶೀಲನೆ ಅಗತ್ಯವಿದೆ',
  },
};

export function getLang() {
  return localStorage.getItem('cp_lang') || 'en';
}

export function setLang(lang) {
  const next = lang === 'kn' ? 'kn' : 'en';
  localStorage.setItem('cp_lang', next);
  return next;
}

export function t(key) {
  const lang = getLang();
  return (DICT[lang] && DICT[lang][key]) || DICT.en[key] || key;
}
