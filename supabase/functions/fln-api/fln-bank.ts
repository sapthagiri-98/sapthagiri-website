// FLN Audit question bank. Kept on the server only: it must never be placed under Portal/ (the public website),
// otherwise the audit can be prepared for. All passages are original.
// Reading steps: 1 letters · 2 words · 3 sentences · 4 short paragraph · 5 story (Class 4–5) · 6 passage (Class 6–7) · 7 passage (Class 8–9)
// Three versions of every step, so a child waiting in the room does not hear the same text again.
export type QA = [question: string, answer: string];
export type Item = { text: string; qa: QA[] };
export type Lang = "en" | "te" | "hi";

export const LETTERS: Record<string, string[]> = {
  "en:NURSERY": "A B C D E F G H I J K L M N O P".split(" "),
  "en": "A B D E F G H K M N P Q R S T W Y Z a b d e f g h j k m n p q r s t y".split(" "),
  "te:LKG": "అ ఆ ఇ ఈ ఉ ఊ ఎ ఏ ఐ ఒ ఓ క గ చ జ ట డ త ద న".split(" "),
  "te": "అ ఆ ఇ ఈ ఉ ఊ ఎ ఏ ఐ ఒ ఓ ఔ క ఖ గ ఘ చ జ ట డ ణ త ద ధ న ప బ భ మ య ర ల వ శ స హ ళ".split(" "),
  "hi:UKG": "अ आ इ ई उ ऊ ए ऐ ओ औ क ख ग घ च छ ज झ ट ठ ड ढ त थ द ध न".split(" "),
  "hi": "अ आ इ ई उ ऊ ए ऐ ओ औ क ख ग घ च छ ज झ ट ठ ड ढ त थ द ध न प फ ब भ म य र ल व श स ह".split(" "),
};

export const READ: Record<Lang, Record<number, Item[]>> = {
  en: {
    2: [
      { text: "cat sun pen red milk hand", qa: [["Which of these words is an animal?", "cat"]] },
      { text: "dog cup bus ten leaf book", qa: [["Which of these words takes us from one place to another?", "bus"]] },
      { text: "hen box bag hot ball fan", qa: [["Which of these words is a bird?", "hen"]] },
    ],
    3: [
      { text: "The cat is on the mat. It is drinking milk.", qa: [["Where is the cat?", "On the mat"], ["What is the cat drinking?", "Milk"]] },
      { text: "Ravi has a red ball. He plays with it.", qa: [["What does Ravi have?", "A (red) ball"], ["What colour is the ball?", "Red"]] },
      { text: "Sita has a new bag. Her book is in the bag.", qa: [["Who has a new bag?", "Sita"], ["Where is the book?", "In the bag"]] },
    ],
    4: [
      { text: "Meena has a small garden. She waters the plants every morning. One day she saw a red flower. She was very happy and showed it to her mother.", qa: [["When does Meena water the plants?", "Every morning"], ["Why was Meena happy?", "She saw a red flower in her garden"]] },
      { text: "Arun goes to school by bus. Today the bus was late. He walked to school with his friend. They reached school before the bell rang.", qa: [["Why did Arun walk today?", "The bus was late"], ["Did they reach school late?", "No, they reached before the bell"]] },
      { text: "A little bird fell from its nest. Raju picked it up gently. He gave it water and some grains. The next day the bird flew away.", qa: [["From where did the bird fall?", "From its nest"], ["How did Raju help the bird?", "He gave it water and grains / picked it up gently"]] },
    ],
    5: [
      { text: "A farmer had two sons who always quarrelled. One day he gave them a bundle of sticks and asked them to break it. They could not. Then he untied the bundle, and they broke the sticks easily. The sons understood and stopped quarrelling.", qa: [["When could the sons break the sticks easily?", "When the bundle was untied / one by one"], ["What did the sons learn?", "If we stay together, we are strong (unity)"]] },
      { text: "Lata found a purse on the road. There was money in it and a card with a name. Her friend said they could buy sweets. Lata shook her head and took the purse to the owner. The old man thanked her with tears in his eyes.", qa: [["How did Lata know whose purse it was?", "There was a card with a name in it"], ["What kind of girl is Lata?", "Honest"]] },
      { text: "It did not rain in the village for many months. The well was almost dry. The children began to save water at school. They used only one mug to wash and gave the used water to the plants. Soon the whole village followed them.", qa: [["Why was the well almost dry?", "It had not rained for many months"], ["What did the children do with the used water?", "They gave it to the plants"]] },
    ],
    6: [
      { text: "Kiran wanted to win the school race, so he practised every evening. On the day of the race, the boy ahead of him slipped and fell. Kiran stopped, helped him to stand and walked with him to the finishing line. He did not win a medal, but the whole school stood up and clapped for him.", qa: [["Why did Kiran stop running?", "To help the boy who had fallen"], ["Why did the school clap for him though he did not win?", "Because he was kind / he helped another instead of winning"]] },
      { text: "Bees visit hundreds of flowers in a day to collect nectar. While they move from flower to flower, they carry pollen with them. This helps plants to make fruits and seeds. If bees disappear, many of the fruits and vegetables we eat may also disappear. So a tiny insect is very important to us.", qa: [["What do bees carry from flower to flower?", "Pollen"], ["Why are bees important to us?", "They help plants make the fruits, seeds and vegetables that we eat"]] },
      { text: "Every Sunday, Farida reads the newspaper to her grandfather because his eyesight is weak. At first she found it boring and read quickly. Slowly she began to enjoy the stories and asked him many questions. Now she knows more about the world than anyone else in her class.", qa: [["Why does Farida read to her grandfather?", "His eyesight is weak"], ["How did reading the newspaper help Farida?", "She learnt a lot about the world"]] },
    ],
    7: [
      { text: "When the new bridge was planned, most villagers were delighted because the journey to town would become shorter. However, old Ramaiah was worried. He had rowed people across the river for forty years, and the bridge would end his work. The village council understood his difficulty and appointed him as the caretaker of the bridge.", qa: [["Why was Ramaiah worried about the bridge?", "He would lose his work of rowing people across the river"], ["How did the council solve his problem?", "They made him the caretaker of the bridge"]] },
      { text: "Many people believe that talent alone brings success. Yet most great players and scientists failed several times before they were noticed. What made them different was their habit of learning from each mistake. Talent may open the door, but regular effort keeps us inside the room.", qa: [["What made great people different from others?", "They learnt from each mistake"], ["What does the last sentence mean?", "Talent helps us begin, but only regular effort brings lasting success"]] },
      { text: "Plastic bags are cheap and convenient, but they remain in the soil for hundreds of years. Cattle often swallow them and fall ill. Although several towns have banned them, the bags have not vanished, because shoppers rarely carry their own. A rule works only when people decide to change their habits.", qa: [["How do plastic bags harm cattle?", "Cattle swallow them and fall ill"], ["Why have the bags not vanished even after the ban?", "People do not carry their own bags / have not changed their habits"]] },
    ],
  },
  te: {
    2: [
      { text: "అమ్మ పలక ఆవు బడి చెట్టు నీరు", qa: [["వీటిలో జంతువు ఏది?", "ఆవు"]] },
      { text: "నాన్న కలము పాలు పువ్వు ఇల్లు గంట", qa: [["వీటిలో మనం తాగేది ఏది?", "పాలు"]] },
      { text: "అక్క పిల్లి గది పండు బండి మాల", qa: [["వీటిలో మనం తినేది ఏది?", "పండు"]] },
    ],
    3: [
      { text: "రవి బడికి వెళ్ళాడు. అతను పాఠం చదివాడు.", qa: [["రవి ఎక్కడికి వెళ్ళాడు?", "బడికి"], ["రవి ఏమి చదివాడు?", "పాఠం"]] },
      { text: "చెట్టు మీద చిలుక ఉంది. అది పండు తింటోంది.", qa: [["చిలుక ఎక్కడ ఉంది?", "చెట్టు మీద"], ["చిలుక ఏమి తింటోంది?", "పండు"]] },
      { text: "అమ్మ పూలు తెచ్చింది. సీత మాల కట్టింది.", qa: [["పూలు ఎవరు తెచ్చారు?", "అమ్మ"], ["సీత ఏమి చేసింది?", "మాల కట్టింది"]] },
    ],
    4: [
      { text: "రాము ఒక మొక్క నాటాడు. రోజూ దానికి నీళ్ళు పోశాడు. కొన్ని రోజులకు ఆ మొక్కకు పువ్వులు పూశాయి. రాము చాలా సంతోషించాడు.", qa: [["రాము రోజూ ఏమి చేశాడు?", "మొక్కకు నీళ్ళు పోశాడు"], ["రాము ఎందుకు సంతోషించాడు?", "మొక్కకు పువ్వులు పూశాయి కాబట్టి"]] },
      { text: "ఒక కాకికి దాహం వేసింది. కుండలో నీళ్ళు అడుగున ఉన్నాయి. కాకి రాళ్ళు తెచ్చి కుండలో వేసింది. నీళ్ళు పైకి వచ్చాయి. కాకి నీళ్ళు తాగింది.", qa: [["కాకి కుండలో ఏమి వేసింది?", "రాళ్ళు"], ["కాకి రాళ్ళు ఎందుకు వేసింది?", "నీళ్ళు పైకి రావడానికి"]] },
      { text: "మా ఊరిలో ఒక చెరువు ఉంది. చెరువులో చేపలు, తామర పువ్వులు ఉన్నాయి. సాయంత్రం పిల్లలు చెరువు గట్టు మీద ఆడుకుంటారు. ఆ చెరువు అంటే మాకు చాలా ఇష్టం.", qa: [["చెరువులో ఏమి ఉన్నాయి?", "చేపలు, తామర పువ్వులు"], ["పిల్లలు ఎప్పుడు ఆడుకుంటారు?", "సాయంత్రం"]] },
    ],
    5: [
      { text: "ఒక రైతుకు ఇద్దరు కొడుకులు. వారు ఎప్పుడూ పోట్లాడుకునేవారు. రైతు వారికి కట్టెల మోపు ఇచ్చి విరవమన్నాడు. వారు విరవలేకపోయారు. మోపు విప్పి ఒక్కొక్క కట్టె ఇచ్చాడు. సులభంగా విరిచారు. కలిసి ఉంటే బలం అని వారికి అర్థమైంది.", qa: [["కొడుకులు కట్టెలను ఎప్పుడు సులభంగా విరిచారు?", "మోపు విప్పి ఒక్కొక్కటి ఇచ్చినప్పుడు"], ["ఈ కథలోని నీతి ఏమిటి?", "కలిసి ఉంటే బలం / ఐకమత్యమే బలం"]] },
      { text: "లతకు దారిలో ఒక సంచి దొరికింది. అందులో డబ్బు, పేరు ఉన్న కార్డు ఉన్నాయి. మిఠాయిలు కొందామని స్నేహితురాలు చెప్పింది. లత ఒప్పుకోలేదు. సంచిని దాని యజమానికి ఇచ్చింది. ఆ తాత లతను మెచ్చుకున్నాడు.", qa: [["సంచిలో ఏమి ఉన్నాయి?", "డబ్బు, పేరు ఉన్న కార్డు"], ["తాత లతను ఎందుకు మెచ్చుకున్నాడు?", "నిజాయితీగా సంచిని తిరిగి ఇచ్చింది కాబట్టి"]] },
      { text: "ఆ ఊరిలో చాలా రోజులు వర్షాలు కురవలేదు. బావి దాదాపు ఎండిపోయింది. బడి పిల్లలు నీటిని పొదుపు చేయడం మొదలుపెట్టారు. వాడిన నీటిని మొక్కలకు పోశారు. వారిని చూసి ఊరి వారందరూ అలాగే చేశారు.", qa: [["బావి ఎందుకు ఎండిపోయింది?", "చాలా రోజులు వర్షాలు కురవలేదు కాబట్టి"], ["పిల్లలు వాడిన నీటిని ఏమి చేశారు?", "మొక్కలకు పోశారు"]] },
    ],
    6: [
      { text: "కిరణ్ పరుగు పందెంలో గెలవాలని ప్రతి రోజూ సాధన చేశాడు. పందెం రోజున ముందు పరుగెత్తుతున్న అబ్బాయి జారి పడ్డాడు. కిరణ్ ఆగి, అతన్ని లేపి, చేయి పట్టుకొని గమ్యం వరకు నడిపించాడు. కిరణ్‌కు బహుమతి రాలేదు. కానీ అందరూ లేచి నిలబడి చప్పట్లు కొట్టారు.", qa: [["కిరణ్ పరుగు ఎందుకు ఆపాడు?", "పడిపోయిన అబ్బాయికి సహాయం చేయడానికి"], ["బహుమతి రాకపోయినా అందరూ చప్పట్లు ఎందుకు కొట్టారు?", "అతని మంచి మనసును / సహాయ గుణాన్ని మెచ్చుకొని"]] },
      { text: "తేనెటీగలు రోజూ వందలాది పువ్వుల మీద వాలి మకరందాన్ని సేకరిస్తాయి. ఆ సమయంలో పుప్పొడిని ఒక పువ్వు నుండి మరొక పువ్వుకు చేరుస్తాయి. దీనివల్ల మొక్కలు కాయలు కాస్తాయి. తేనెటీగలు లేకపోతే మనకు పండ్లు, కూరగాయలు దొరకడం కష్టం.", qa: [["తేనెటీగలు పువ్వుల నుండి ఏమి సేకరిస్తాయి?", "మకరందం"], ["తేనెటీగలు మనకు ఎలా ఉపయోగపడతాయి?", "పుప్పొడిని చేర్చి కాయలు, పండ్లు కాయడానికి సహాయపడతాయి"]] },
      { text: "ఫరీదా ప్రతి ఆదివారం తాతయ్యకు దినపత్రిక చదివి వినిపిస్తుంది. ఆయనకు చూపు సరిగా కనిపించదు. మొదట్లో ఆమెకు విసుగు వేసేది. క్రమంగా వార్తల మీద ఆసక్తి పెరిగింది. ఇప్పుడు తరగతిలో అందరికంటే ఎక్కువ విషయాలు ఆమెకే తెలుసు.", qa: [["ఫరీదా తాతయ్యకు దినపత్రిక ఎందుకు చదువుతుంది?", "ఆయనకు చూపు సరిగా కనిపించదు కాబట్టి"], ["చదవడం వల్ల ఫరీదాకు కలిగిన లాభం ఏమిటి?", "చాలా విషయాలు తెలిశాయి"]] },
    ],
    7: [
      { text: "నదిపై వంతెన కడతారని తెలిసి గ్రామస్థులు సంతోషించారు. పట్టణానికి ప్రయాణం సులభమవుతుందని వారి ఆశ. కానీ రామయ్య మాత్రం దిగులుపడ్డాడు. నలభై ఏళ్ళుగా పడవ నడుపుతూ బతుకుతున్న అతని ఉపాధి పోతుంది. అతని కష్టాన్ని గుర్తించిన పంచాయతీ, వంతెనను చూసుకునే బాధ్యతను అతనికే అప్పగించింది.", qa: [["రామయ్య ఎందుకు దిగులుపడ్డాడు?", "వంతెన వస్తే పడవ నడిపే ఉపాధి పోతుంది కాబట్టి"], ["పంచాయతీ అతని సమస్యను ఎలా పరిష్కరించింది?", "వంతెనను చూసుకునే బాధ్యతను అతనికి ఇచ్చింది"]] },
      { text: "ప్రతిభ ఉంటే చాలు, విజయం దానంతట అదే వస్తుందని చాలామంది అనుకుంటారు. కానీ గొప్ప శాస్త్రవేత్తలు, క్రీడాకారులు ఎన్నోసార్లు ఓడిపోయారు. ప్రతి ఓటమి నుండి పాఠం నేర్చుకోవడమే వారిని ప్రత్యేకంగా నిలిపింది. ప్రతిభ దారి చూపుతుంది, నిరంతర కృషి గమ్యాన్ని చేరుస్తుంది.", qa: [["గొప్పవారిని ప్రత్యేకంగా నిలిపినది ఏమిటి?", "ప్రతి ఓటమి నుండి పాఠం నేర్చుకోవడం"], ["చివరి వాక్యానికి అర్థం ఏమిటి?", "ప్రతిభ ఒక్కటే చాలదు, నిరంతర కృషితోనే విజయం వస్తుంది"]] },
      { text: "ప్లాస్టిక్ సంచులు చవకగా దొరుకుతాయి. కానీ అవి వందల ఏళ్ళు మట్టిలో కలిసిపోవు. పశువులు వాటిని మింగి జబ్బు పడుతున్నాయి. చాలా పట్టణాలు వాటిని నిషేధించినా వాడకం తగ్గలేదు. ఎందుకంటే ప్రజలు తమ సొంత సంచిని తీసుకువెళ్ళడం లేదు. అలవాట్లు మారితేనే నియమాలు ఫలిస్తాయి.", qa: [["ప్లాస్టిక్ వల్ల పశువులకు కలిగే హాని ఏమిటి?", "వాటిని మింగి జబ్బు పడుతున్నాయి"], ["నిషేధించినా వాడకం ఎందుకు తగ్గలేదు?", "ప్రజలు సొంత సంచి తీసుకువెళ్ళడం లేదు / అలవాట్లు మారలేదు"]] },
    ],
  },
  hi: {
    2: [
      { text: "घर जल आम बस कमल नाक", qa: [["इनमें से फल कौन-सा है?", "आम"]] },
      { text: "फल नल सड़क गाय किताब पानी", qa: [["इनमें से जानवर कौन-सा है?", "गाय"]] },
      { text: "वन रथ माला दूध मकान पतंग", qa: [["इनमें से हम क्या पीते हैं?", "दूध"]] },
    ],
    3: [
      { text: "राम घर जाता है। वह दूध पीता है।", qa: [["राम कहाँ जाता है?", "घर"], ["राम क्या पीता है?", "दूध"]] },
      { text: "पेड़ पर चिड़िया है। वह गाना गाती है।", qa: [["चिड़िया कहाँ है?", "पेड़ पर"], ["चिड़िया क्या करती है?", "गाना गाती है"]] },
      { text: "सीता के पास किताब है। वह रोज़ पढ़ती है।", qa: [["सीता के पास क्या है?", "किताब"], ["सीता रोज़ क्या करती है?", "पढ़ती है"]] },
    ],
    4: [
      { text: "मेरा नाम मोहन है। मेरे घर में एक गाय है। गाय का रंग सफ़ेद है। वह हरी घास खाती है और मीठा दूध देती है।", qa: [["गाय का रंग कैसा है?", "सफ़ेद"], ["गाय क्या खाती है?", "हरी घास"]] },
      { text: "आज रविवार है। गीता अपने पिताजी के साथ बाज़ार गई। उसने लाल गुब्बारा खरीदा। घर आकर उसने गुब्बारा अपने छोटे भाई को दिया।", qa: [["गीता किसके साथ बाज़ार गई?", "अपने पिताजी के साथ"], ["गीता ने गुब्बारा किसे दिया?", "अपने छोटे भाई को"]] },
      { text: "एक चींटी नदी में गिर गई। एक कबूतर ने उसे देखा। उसने एक पत्ता पानी में डाल दिया। चींटी पत्ते पर चढ़ गई और बच गई।", qa: [["चींटी कहाँ गिर गई?", "नदी में"], ["कबूतर ने चींटी की मदद कैसे की?", "पानी में पत्ता डालकर"]] },
    ],
    5: [
      { text: "एक किसान के दो बेटे थे। वे हमेशा झगड़ते थे। किसान ने उन्हें लकड़ियों का गट्ठर दिया और तोड़ने को कहा। वे नहीं तोड़ सके। फिर उसने एक-एक लकड़ी दी। लकड़ियाँ आसानी से टूट गईं। बेटे समझ गए कि मिलकर रहना अच्छा है।", qa: [["बेटे क्या नहीं तोड़ सके?", "लकड़ियों का गट्ठर"], ["इस कहानी से क्या सीख मिलती है?", "मिलकर रहना चाहिए / एकता में बल है"]] },
      { text: "लता को रास्ते में एक थैला मिला। उसमें पैसे और एक पता लिखा कागज़ था। सहेली ने कहा कि मिठाई खरीदते हैं। लता ने मना कर दिया। उसने थैला उसके मालिक को लौटा दिया। मालिक बहुत खुश हुआ।", qa: [["थैले में क्या था?", "पैसे और पता लिखा कागज़"], ["लता कैसी लड़की है?", "ईमानदार"]] },
      { text: "गाँव में बहुत दिनों से बारिश नहीं हुई। कुआँ सूखने लगा। स्कूल के बच्चे पानी बचाने लगे। वे हाथ धोने का पानी पौधों में डालते थे। यह देखकर गाँव के लोग भी पानी बचाने लगे।", qa: [["कुआँ क्यों सूखने लगा?", "बहुत दिनों से बारिश नहीं हुई"], ["बच्चे हाथ धोने का पानी कहाँ डालते थे?", "पौधों में"]] },
    ],
    6: [
      { text: "किरण दौड़ जीतने के लिए रोज़ अभ्यास करता था। दौड़ के दिन उसके आगे वाला लड़का फिसलकर गिर पड़ा। किरण रुक गया। उसने उस लड़के को उठाया और उसके साथ चलकर दौड़ पूरी की। उसे पुरस्कार नहीं मिला, पर सब लोगों ने खड़े होकर तालियाँ बजाईं।", qa: [["किरण दौड़ते-दौड़ते क्यों रुक गया?", "गिरे हुए लड़के की मदद करने के लिए"], ["लोगों ने तालियाँ क्यों बजाईं?", "क्योंकि किरण ने दूसरे की मदद की"]] },
      { text: "मधुमक्खियाँ दिन भर फूलों से रस इकट्ठा करती हैं। वे पराग को एक फूल से दूसरे फूल तक पहुँचाती हैं। इससे पौधों में फल और बीज बनते हैं। अगर मधुमक्खियाँ न रहें, तो हमें बहुत-से फल और सब्ज़ियाँ नहीं मिलेंगी।", qa: [["मधुमक्खियाँ फूलों से क्या इकट्ठा करती हैं?", "रस"], ["मधुमक्खियाँ हमारे लिए क्यों ज़रूरी हैं?", "उनके कारण पौधों में फल और बीज बनते हैं"]] },
      { text: "फ़रीदा हर रविवार अपने दादाजी को अख़बार पढ़कर सुनाती है, क्योंकि उन्हें ठीक से दिखाई नहीं देता। पहले उसे यह काम अच्छा नहीं लगता था। धीरे-धीरे उसे समाचारों में रुचि होने लगी। अब वह अपनी कक्षा में सबसे अधिक बातें जानती है।", qa: [["फ़रीदा दादाजी को अख़बार क्यों सुनाती है?", "उन्हें ठीक से दिखाई नहीं देता"], ["अख़बार पढ़ने से फ़रीदा को क्या लाभ हुआ?", "वह बहुत-सी बातें जान गई"]] },
    ],
    7: [
      { text: "नदी पर पुल बनने की ख़बर से गाँव वाले बहुत खुश हुए, क्योंकि शहर जाना आसान हो जाता। लेकिन रामय्या चिंतित था। वह चालीस वर्षों से नाव चलाकर अपना घर चलाता था। पुल बनने पर उसका काम बंद हो जाता। पंचायत ने उसकी परेशानी समझी और उसे पुल की देखभाल का काम दे दिया।", qa: [["रामय्या क्यों चिंतित था?", "पुल बनने से उसका नाव चलाने का काम बंद हो जाता"], ["पंचायत ने उसकी समस्या कैसे सुलझाई?", "उसे पुल की देखभाल का काम दिया"]] },
      { text: "बहुत-से लोग मानते हैं कि केवल प्रतिभा से सफलता मिलती है। लेकिन महान वैज्ञानिक और खिलाड़ी भी कई बार असफल हुए। उन्होंने अपनी हर गलती से कुछ सीखा। यही आदत उन्हें दूसरों से अलग बनाती है। प्रतिभा रास्ता दिखाती है, पर मेहनत मंज़िल तक पहुँचाती है।", qa: [["महान लोगों की कौन-सी आदत उन्हें अलग बनाती है?", "अपनी हर गलती से सीखना"], ["अंतिम वाक्य का क्या अर्थ है?", "केवल प्रतिभा काफ़ी नहीं, सफलता के लिए मेहनत ज़रूरी है"]] },
      { text: "प्लास्टिक की थैलियाँ सस्ती होती हैं, पर वे सैकड़ों वर्षों तक मिट्टी में नहीं गलतीं। पशु उन्हें निगलकर बीमार पड़ जाते हैं। कई शहरों ने उन पर रोक लगाई, फिर भी उनका उपयोग कम नहीं हुआ, क्योंकि लोग अपना थैला साथ नहीं ले जाते। आदतें बदलने से ही नियम सफल होते हैं।", qa: [["प्लास्टिक से पशुओं को क्या हानि होती है?", "वे उसे निगलकर बीमार पड़ जाते हैं"], ["रोक लगाने पर भी उपयोग कम क्यों नहीं हुआ?", "लोग अपना थैला साथ नहीं ले जाते"]] },
    ],
  },
};

// Dictation: five items per step, two sets (the set changes with every audit round). "?" items are answered in writing.
export const WRITE: Record<Lang, Record<number, string[][]>> = {
  en: {
    2: [["cat", "pen", "sun", "red", "milk"], ["bag", "ten", "cup", "hot", "fish"]],
    3: [["ball", "tree", "water", "I am a boy / girl.", "This is my book."], ["bird", "green", "table", "I like milk.", "The cat is black."]],
    4: [["school", "flower", "My mother is kind.", "We play in the evening.", "The birds fly in the sky."], ["friend", "garden", "I go to school.", "She has two books.", "The sun rises in the east."]],
    5: [["beautiful", "vegetable", "Birds build their nests on trees.", "We should help our parents.", "Where do you live?"], ["important", "different", "The farmer works in the field.", "Please close the door.", "What is your name?"]],
    6: [["knowledge", "environment", "Trees give us fresh air and shade.", "He could not come because he was ill.", "Answer in one sentence: Why should we save water?"], ["neighbour", "government", "Honesty is the best policy.", "She finished her homework before dinner.", "Answer in one sentence: Why should we plant trees?"]],
    7: [["opportunity", "responsibility", "Although it was raining, the match continued.", "If you work hard, you will succeed.", "Answer in two sentences: What do you want to become, and why?"], ["necessary", "achievement", "The teacher asked us whether we had understood.", "Neither the boys nor the girls were late.", "Answer in two sentences: What is the biggest problem in your village or town?"]],
  },
  te: {
    2: [["అమ్మ", "బడి", "ఆవు", "పలక", "చెట్టు"], ["నాన్న", "గంట", "పాలు", "మాల", "పువ్వు"]],
    3: [["పుస్తకం", "చిలుక", "నేను బడికి వెళ్తాను.", "అమ్మ వంట చేసింది.", "ఇది మా ఇల్లు."], ["స్నేహం", "కాకి", "నాకు పాలు ఇష్టం.", "రవి పాట పాడాడు.", "అది పెద్ద చెట్టు."]],
    4: [["సూర్యుడు", "విద్యార్థి", "పక్షులు ఆకాశంలో ఎగురుతాయి.", "మేము సాయంత్రం ఆడుకుంటాము.", "రైతు పొలంలో పని చేస్తాడు."], ["చంద్రుడు", "ఉపాధ్యాయుడు", "చెట్లు మనకు నీడ ఇస్తాయి.", "పిల్లలు పాఠం చదువుతున్నారు.", "మా ఊరిలో చెరువు ఉంది."]],
    5: [["స్వాతంత్ర్యం", "ఆరోగ్యం", "మనం పెద్దలను గౌరవించాలి.", "వర్షం పడితే పంటలు బాగా పండుతాయి.", "నీకు ఇష్టమైన పండుగ ఏది?"], ["సంక్రాంతి", "పరిశుభ్రత", "ఐకమత్యమే మహాబలం.", "నీటిని వృథా చేయకూడదు.", "నీ స్నేహితుని పేరు ఏమిటి?"]],
    6: [["కృతజ్ఞత", "పర్యావరణం", "కష్టపడితే విజయం తప్పక వస్తుంది.", "చెట్లను నరికితే వర్షాలు తగ్గుతాయి.", "ఒక వాక్యంలో జవాబు రాయండి: నీటిని ఎందుకు పొదుపు చేయాలి?"], ["సంస్కృతి", "విజ్ఞానం", "చదువు మనిషికి వెలుగునిస్తుంది.", "ఇతరులకు సహాయం చేయడం మంచి గుణం.", "ఒక వాక్యంలో జవాబు రాయండి: చెట్లను ఎందుకు పెంచాలి?"]],
    7: [["ప్రజాస్వామ్యం", "ఆత్మవిశ్వాసం", "వర్షం కురుస్తున్నా ఆట కొనసాగింది.", "మంచి అలవాట్లే మన భవిష్యత్తును నిర్ణయిస్తాయి.", "రెండు వాక్యాల్లో రాయండి: నువ్వు ఏమి కావాలనుకుంటున్నావు? ఎందుకు?"], ["సమాజసేవ", "బాధ్యత", "తప్పు చేసినప్పుడు ఒప్పుకోవడం ధైర్యం.", "పుస్తకాలు మనకు నిజమైన స్నేహితులు.", "రెండు వాక్యాల్లో రాయండి: మీ ఊరిలో ఉన్న పెద్ద సమస్య ఏమిటి?"]],
  },
  hi: {
    2: [["घर", "जल", "कमल", "आम", "नाक"], ["फल", "बस", "सड़क", "गाय", "दूध"]],
    3: [["किताब", "पानी", "चिड़िया", "यह मेरा घर है।", "राम दूध पीता है।"], ["माता", "पेड़", "मछली", "यह मेरी किताब है।", "सीता गाना गाती है।"]],
    4: [["सूरज", "बाज़ार", "गाय घास खाती है।", "मैं रोज़ स्कूल जाता हूँ / जाती हूँ।", "पेड़ पर दो चिड़ियाँ हैं।"], ["दोस्त", "मिठाई", "आज बहुत गर्मी है।", "मेरे पास लाल गेंद है।", "बच्चे मैदान में खेलते हैं।"]],
    5: [["परिवार", "त्योहार", "किसान खेत में काम करता है।", "हमें पानी बचाना चाहिए।", "तुम्हारा नाम क्या है?"], ["विद्यालय", "सुंदर", "हम अपने बड़ों का आदर करते हैं।", "पेड़ हमें छाया देते हैं।", "तुम कहाँ रहते हो?"]],
    6: [["स्वास्थ्य", "पुस्तकालय", "मेहनत करने से सफलता मिलती है।", "हमें अपने आसपास सफ़ाई रखनी चाहिए।", "एक वाक्य में उत्तर लिखिए: हमें पानी क्यों बचाना चाहिए?"], ["स्वतंत्रता", "प्रकृति", "सच बोलना अच्छी आदत है।", "वह बीमार था, इसलिए स्कूल नहीं आया।", "एक वाक्य में उत्तर लिखिए: पेड़ क्यों लगाने चाहिए?"]],
    7: [["आत्मविश्वास", "पर्यावरण", "बारिश होने पर भी खेल चलता रहा।", "अच्छी आदतें हमारा भविष्य बनाती हैं।", "दो वाक्यों में लिखिए: आप क्या बनना चाहते हैं और क्यों?"], ["ज़िम्मेदारी", "संस्कृति", "अपनी गलती मान लेना साहस की बात है।", "पुस्तकें हमारी सच्ची मित्र हैं।", "दो वाक्यों में लिखिए: आपके गाँव या शहर की सबसे बड़ी समस्या क्या है?"]],
  },
};

// Spoken English: asked and answered orally. Any sensible answer is right; the sample shows what a full answer sounds like.
export const SPEAK: Record<"a" | "b" | "c" | "d" | "e", QA[][]> = {
  a: [[["What is your name?", "My name is …"], ["How are you?", "I am fine."]], [["Good morning! What is your name?", "Good morning. My name is …"], ["(Show a book) What is this?", "This is a book."]], [["How are you?", "I am fine."], ["(Show a pen) What is this?", "This is a pen."]]],
  b: [[["What is your father's name?", "My father's name is …"], ["What do you eat in the morning?", "I eat …"]], [["Which class are you in?", "I am in Class …"], ["What do you do in the evening?", "I play / read …"]], [["Who is your best friend?", "My best friend is …"], ["How do you come to school?", "I come by bus / I walk to school."]]],
  c: [[["What did you do yesterday evening?", "I played … / I did my homework."], ["What are you doing now?", "I am talking to you / answering questions."]], [["What will you do on Sunday?", "I will …"], ["What did you eat last night?", "I ate …"]], [["What does your mother do every morning?", "She cooks / She goes to …"], ["Where did you go last Sunday?", "I went to …"]]],
  d: [[["Tell me two things about your best friend.", "He/She is … He/She likes …"], ["What will you do in the Sankranti holidays?", "I will …"]], [["Tell me two things about your village or town.", "My town is … It has …"], ["Ask me any one question in English.", "Any correct question, e.g. Where do you live, sir / madam?"]], [["What were you doing at 7 o'clock yesterday evening?", "I was …ing …"], ["Politely ask your teacher for permission to drink water.", "May I / Can I please go and drink water?"]]],
  e: [[["What do you want to become, and why?", "I want to become … because …"], ["If you were the principal for one day, what would you change?", "I would … "]], [["Which subject do you find difficult, and why?", "I find … difficult because …"], ["Tell me about something you did well this year.", "I … (two or three sentences)"]], [["Is a mobile phone good or bad for students? Why?", "It is … because …"], ["Tell me about a person you admire.", "I admire … because …"]]],
};
