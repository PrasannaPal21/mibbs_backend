import type { BotLocale } from '../whatsapp-bot.types';

type Dict = Record<string, string>;

const EN: Dict = {
  choose_locale: 'Welcome to MIBBS on WhatsApp.\nChoose your language:\n1. English\n2. हिन्दी\n3. తెలుగు',
  choose_path:
    'Do you already have a MIBBS account?\n1. Existing account\n2. Create new account\n3. Open web app',
  ask_email: 'Reply with the email address on your MIBBS account.',
  ask_otp: 'Enter the 6-digit code we emailed you.',
  ask_name: 'What should we call you? (your name)',
  ask_new_email: 'What email should we use for your new MIBBS account?',
  linked_ok: 'You are verified. Reply *menu* anytime.',
  menu:
    'MIBBS menu:\n1. Questionnaire\n2. My plan\n3. Change budget\n4. Log spend\n5. Progress\n6. PDF report\n7. Edit profile\n8. Ask AI\n9. Feedback\n0. Open web app\n\nCommands: menu | back | cancel | help | stop',
  help:
    'I can help with questionnaire, plan summary, budget changes, spend logging, progress, PDF reports, basic profile edits, AI Q&A, and feedback.\nCharts, complex edits, and password/security use the web app.\nCommands: *menu* *back* *cancel* *help* *stop*',
  need_link: 'Please verify your MIBBS account before I can show private data.',
  confirm_prompt: 'Please confirm this change:\n{summary}\n\n1. Confirm\n2. Cancel',
  cancelled: 'Cancelled. Nothing was changed. Reply *menu* for options.',
  confirmed: 'Done. {summary}',
  opted_out: 'You are opted out of MIBBS WhatsApp messages. Reply *START* to opt back in.',
  resumed: 'Welcome back. Your previous session expired. Reply *menu* to continue.',
  invalid: 'I did not understand that. Reply *help* or *menu*.',
  stop_ack: 'Stopped. Reply *menu* to continue, or *stop* again to opt out of WhatsApp messages.',
  handoff: 'Continue on the web (link expires soon):\n{url}',
  ai_hint: 'Ask a question about your profile, plan, spend, or compliance. Reply *menu* to exit.',
};

const HI: Dict = {
  ...EN,
  choose_locale: 'MIBBS WhatsApp में आपका स्वागत है।\nभाषा चुनें:\n1. English\n2. हिन्दी\n3. తెలుగు',
  choose_path:
    'क्या आपके पास MIBBS खाता है?\n1. मौजूदा खाता\n2. नया खाता\n3. वेब ऐप खोलें',
  ask_email: 'अपने MIBBS खाते का ईमेल लिखें।',
  ask_otp: 'ईमेल पर भेजा गया 6 अंकों का कोड लिखें।',
  ask_name: 'आपका नाम क्या है?',
  ask_new_email: 'नए खाते के लिए ईमेल लिखें।',
  linked_ok: 'सत्यापन हो गया। कभी भी *menu* लिखें।',
  menu:
    'MIBBS मेनू:\n1. प्रश्नावली\n2. मेरी योजना\n3. बजट बदलें\n4. खर्च लिखें\n5. प्रगति\n6. PDF रिपोर्ट\n7. प्रोफ़ाइल\n8. AI से पूछें\n9. प्रतिक्रिया\n0. वेब ऐप\n\nकमांड: menu | back | cancel | help | stop',
  help:
    'मैं प्रश्नावली, योजना, बजट, खर्च, प्रगति, PDF, प्रोफ़ाइल, AI और प्रतिक्रिया में मदद कर सकता हूँ।\nचार्ट और पासवर्ड के लिए वेब ऐप उपयोग करें।',
  need_link: 'निजी डेटा दिखाने से पहले खाता सत्यापित करें।',
  confirm_prompt: 'कृपया पुष्टि करें:\n{summary}\n\n1. Confirm\n2. Cancel',
  cancelled: 'रद्द। कोई बदलाव नहीं। *menu* लिखें।',
  confirmed: 'हो गया। {summary}',
  opted_out: 'आपने WhatsApp संदेश बंद कर दिए। फिर से शुरू करने के लिए *START* लिखें।',
  resumed: 'वापसी पर स्वागत है। सत्र समाप्त हो गया था। *menu* लिखें।',
  invalid: 'समझ नहीं आया। *help* या *menu* लिखें।',
  stop_ack: 'रोक दिया। जारी रखने के लिए *menu*, पूरी तरह बंद करने के लिए फिर *stop*।',
  handoff: 'वेब पर जारी रखें (लिंक जल्द समाप्त होगा):\n{url}',
  ai_hint: 'प्रोफ़ाइल, योजना या खर्च के बारे में पूछें। बाहर निकलने के लिए *menu*।',
};

const TE: Dict = {
  ...EN,
  choose_locale: 'MIBBS WhatsApp కు స్వాగతం.\nభాష ఎంచుకోండి:\n1. English\n2. हिन्दी\n3. తెలుగు',
  choose_path:
    'మీకు MIBBS ఖాతా ఉందా?\n1. ఉన్న ఖాతా\n2. కొత్త ఖాతా\n3. వెబ్ యాప్',
  ask_email: 'మీ MIBBS ఇమెయిల్ రాయండి.',
  ask_otp: 'ఇమెయిల్‌లో వచ్చిన 6 అంకెల కోడ్ రాయండి.',
  ask_name: 'మీ పేరు ఏమిటి?',
  ask_new_email: 'కొత్త ఖాతా కోసం ఇమెయిల్ రాయండి.',
  linked_ok: 'ధృవీకరణ అయింది. ఎప్పుడైనా *menu* రాయండి.',
  menu:
    'MIBBS మెనూ:\n1. ప్రశ్నావళి\n2. నా ప్లాన్\n3. బడ్జెట్ మార్చండి\n4. ఖర్చు నమోదు\n5. పురోగతి\n6. PDF రిపోర్ట్\n7. ప్రొఫైల్\n8. AI అడగండి\n9. అభిప్రాయం\n0. వెబ్ యాప్\n\nకమాండ్‌లు: menu | back | cancel | help | stop',
  help:
    'ప్రశ్నావళి, ప్లాన్, బడ్జెట్, ఖర్చు, పురోగతి, PDF, ప్రొఫైల్, AI, అభిప్రాయంలో సహాయం చేస్తాను.\nచార్ట్‌లు మరియు పాస్‌వర్డ్ కోసం వెబ్ యాప్ ఉపయోగించండి.',
  need_link: 'వ్యక్తిగత డేటా చూపడానికి ముందు ఖాతాను ధృవీకరించండి.',
  confirm_prompt: 'దయచేసి నిర్ధారించండి:\n{summary}\n\n1. Confirm\n2. Cancel',
  cancelled: 'రద్దు. మార్పు లేదు. *menu* రాయండి.',
  confirmed: 'అయింది. {summary}',
  opted_out: 'WhatsApp సందేశాలు నిలిపివేశారు. మళ్లీ ప్రారంభించడానికి *START* రాయండి.',
  resumed: 'తిరిగి స్వాగతం. సెషన్ ముగిసింది. *menu* రాయండి.',
  invalid: 'అర్థం కాలేదు. *help* లేదా *menu* రాయండి.',
  stop_ack: 'ఆపేశాను. కొనసాగించడానికి *menu*, పూర్తిగా ఆపడానికి మళ్లీ *stop*.',
  handoff: 'వెబ్‌లో కొనసాగించండి (లింక్ త్వరలో గడువు ముగుస్తుంది):\n{url}',
  ai_hint: 'ప్రొఫైల్, ప్లాన్ లేదా ఖర్చు గురించి అడగండి. నిష్క్రమించడానికి *menu*.',
};

const TABLES: Record<BotLocale, Dict> = { EN, HI, TE };

export function t(locale: BotLocale, key: string, vars?: Record<string, string>): string {
  const table = TABLES[locale] ?? EN;
  let s = table[key] ?? EN[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.replaceAll(`{${k}}`, v);
    }
  }
  return s;
}
