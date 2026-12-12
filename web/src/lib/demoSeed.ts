import { doc, increment, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { apiFetch, auth } from './firebase';
import { db } from './firestoreDb';
import { writeAuditLog } from './audit';
import { listCourseQuestions, listCourses, listTaxonomyNodes, syncAnswerKeysToServer } from './dataService';
import { ASSESSMENT_TEMPLATES } from '@shared/assessmentTemplates';
import { normaliseAnswerText, type Difficulty, type UserProfile } from '@shared/types';

interface SeededImageMeta {
  imageId: string;
  originalPath: string;
  variants: { thumb: string; display: string; zoom: string };
  width: number;
  height: number;
  bytes: number;
  mime: string;
  sha256: string;
  phash: string;
  key: string;
  title: string;
  topicKey: 'brachial' | 'forearm' | 'heart' | 'thorax_wall' | 'lungs';
  ownerOrSource: string;
  licence: string;
  attribution: string;
  pins: Array<{ label: string; x: number; y: number }>;
}

interface SpotQuestionBlueprint {
  plateKey: string;
  pinIndex: number;
  topicKey: 'brachial' | 'forearm' | 'heart' | 'thorax_wall' | 'lungs';
  difficulty: Difficulty;
  tags: string[];
  stem: string;
  partAPrompt: string;
  partAAnswers: string[];
  partBPrompt: string;
  partBAnswers: string[];
  explanation: string;
}

const SPOT_QUESTION_BLUEPRINTS: SpotQuestionBlueprint[] = [
  // Plate I: Brachial Plexus & Axillary Relations (3 questions)
  {
    plateKey: 'plate_brachial_plexus',
    pinIndex: 0,
    topicKey: 'brachial',
    difficulty: 'medium',
    tags: ['upper-limb', 'brachial-plexus', 'axilla'],
    stem: 'Examine Plate I showing the roots, trunks, and cords of the brachial plexus.',
    partAPrompt: 'Identify the root/upper trunk region marked 1.',
    partAAnswers: ['C5 and C6 roots', 'Upper trunk', 'Superior trunk'],
    partBPrompt: 'Name the classic palsy resulting from traction injury to this site.',
    partBAnswers: ['Erb palsy', 'Erb-Duchenne palsy', 'Waiter tip deformity'],
    explanation: 'Traction on the upper trunk (C5-C6, Erb point) damages suprascapular, musculocutaneous, and axillary outflow causing Erb-Duchenne palsy.',
  },
  {
    plateKey: 'plate_brachial_plexus',
    pinIndex: 1,
    topicKey: 'brachial',
    difficulty: 'medium',
    tags: ['upper-limb', 'brachial-plexus'],
    stem: 'Examine Plate I demonstrating the terminal branches of the brachial plexus cords.',
    partAPrompt: 'Identify the central nerve formed by lateral and medial cords marked 2.',
    partAAnswers: ['Median nerve'],
    partBPrompt: 'State its spinal root value.',
    partBAnswers: ['C5 to T1', 'C5-T1', 'C6-T1'],
    explanation: 'The median nerve arises from lateral (C5-C7) and medial (C8-T1) roots embracing the third part of the axillary artery.',
  },
  {
    plateKey: 'plate_brachial_plexus',
    pinIndex: 2,
    topicKey: 'brachial',
    difficulty: 'easy',
    tags: ['upper-limb', 'axilla', 'vessels'],
    stem: 'Examine Plate I showing the neurovascular bundle traversing the axilla.',
    partAPrompt: 'Identify the major vein lying anteromedial to the brachial plexus marked 3.',
    partAAnswers: ['Axillary vein'],
    partBPrompt: 'At the lateral border of which rib does this vessel begin?',
    partBAnswers: ['First rib', '1st rib'],
    explanation: 'The axillary vein begins at the lower border of teres major as the continuation of the basilic vein and ends at the outer border of the first rib as the subclavian vein.',
  },
  // Plate II: Cubital Fossa & Anterior Arm (3 questions)
  {
    plateKey: 'plate_cubital_fossa',
    pinIndex: 0,
    topicKey: 'brachial',
    difficulty: 'easy',
    tags: ['upper-limb', 'arm', 'cubital-fossa'],
    stem: 'Examine Plate II illustrating the anterior compartment of the arm and cubital fossa.',
    partAPrompt: 'Identify the prominent flexor muscle belly marked 1.',
    partAAnswers: ['Biceps brachii', 'Biceps brachii muscle'],
    partBPrompt: 'Name the peripheral nerve supplying this muscle.',
    partBAnswers: ['Musculocutaneous nerve'],
    explanation: 'Biceps brachii is innervated by the musculocutaneous nerve (C5-C6) and acts as a powerful supinator and elbow flexor.',
  },
  {
    plateKey: 'plate_cubital_fossa',
    pinIndex: 1,
    topicKey: 'brachial',
    difficulty: 'medium',
    tags: ['upper-limb', 'cubital-fossa', 'arteries'],
    stem: 'Examine Plate II showing the contents of the cubital fossa from lateral to medial.',
    partAPrompt: 'Identify the arterial bifurcation marked 2.',
    partAAnswers: ['Brachial artery', 'Brachial artery bifurcation'],
    partBPrompt: 'Which two terminal arteries arise at this level?',
    partBAnswers: ['Radial and ulnar arteries', 'Radial artery and ulnar artery'],
    explanation: 'Opposite the neck of the radius in the cubital fossa, the brachial artery divides into the radial and ulnar arteries.',
  },
  {
    plateKey: 'plate_cubital_fossa',
    pinIndex: 2,
    topicKey: 'brachial',
    difficulty: 'easy',
    tags: ['upper-limb', 'cubital-fossa', 'nerves'],
    stem: 'Examine Plate II depicting structures passing beneath the bicipital aponeurosis.',
    partAPrompt: 'Identify the medial-most neural structure in the cubital fossa marked 3.',
    partAAnswers: ['Median nerve'],
    partBPrompt: 'Which muscle does it typically pass between just distal to the fossa?',
    partBAnswers: ['Pronator teres', 'Two heads of pronator teres'],
    explanation: 'From lateral to medial, the cubital fossa contains: Tendon of biceps, Brachial artery, and Median nerve (TAN), which exits between the two heads of pronator teres.',
  },
  // Plate III: Scapular Region & Rotator Cuff (3 questions)
  {
    plateKey: 'plate_rotator_cuff',
    pinIndex: 0,
    topicKey: 'brachial',
    difficulty: 'easy',
    tags: ['upper-limb', 'shoulder', 'rotator-cuff'],
    stem: 'Examine Plate III showing a posterior view of the scapula and rotator cuff.',
    partAPrompt: 'Identify the muscle occupying the fossa above the spine of the scapula marked 1.',
    partAAnswers: ['Supraspinatus', 'Supraspinatus muscle'],
    partBPrompt: 'What is the primary action of this muscle during shoulder abduction?',
    partBAnswers: ['Initiates abduction', 'Initiates first 15 degrees of abduction', 'Shoulder abduction initiation'],
    explanation: 'Supraspinatus (suprascapular nerve, C5-C6) initiates the first 15 degrees of glenohumeral abduction before deltoid takes over.',
  },
  {
    plateKey: 'plate_rotator_cuff',
    pinIndex: 1,
    topicKey: 'brachial',
    difficulty: 'medium',
    tags: ['upper-limb', 'shoulder', 'rotator-cuff'],
    stem: 'Examine Plate III illustrating the posterior scapular musculature.',
    partAPrompt: 'Identify the muscle below the scapular spine marked 2.',
    partAAnswers: ['Infraspinatus', 'Infraspinatus muscle'],
    partBPrompt: 'State its main action on the humerus.',
    partBAnswers: ['Lateral rotation', 'External rotation'],
    explanation: 'Infraspinatus inserts on the middle facet of the greater tubercle and acts as the primary lateral (external) rotator of the humerus.',
  },
  {
    plateKey: 'plate_rotator_cuff',
    pinIndex: 2,
    topicKey: 'brachial',
    difficulty: 'hard',
    tags: ['upper-limb', 'shoulder', 'nerves'],
    stem: 'Examine Plate III highlighting the surgical neck of the humerus.',
    partAPrompt: 'Identify the nerve winding around the surgical neck marked 3.',
    partAAnswers: ['Axillary nerve', 'Circumflex nerve'],
    partBPrompt: 'Name the cutaneous patch supplied by its upper lateral branch.',
    partBAnswers: ['Regimental badge area', 'Skin over lower deltoid'],
    explanation: 'The axillary nerve and posterior circumflex humeral artery pass through the quadrangular space around the surgical neck; injury flattens deltoid and numbs the regimental badge area.',
  },
  // Plate IV: Distal Forearm & Carpal Tunnel (3 questions)
  {
    plateKey: 'plate_carpal_tunnel',
    pinIndex: 0,
    topicKey: 'forearm',
    difficulty: 'easy',
    tags: ['upper-limb', 'wrist', 'carpal-tunnel'],
    stem: 'Examine Plate IV showing a cross-section of the wrist at the carpal tunnel.',
    partAPrompt: 'Identify the thick fibrous roof of the tunnel marked 1.',
    partAAnswers: ['Flexor retinaculum', 'Transverse carpal ligament'],
    partBPrompt: 'Name the medial bony attachment of this ligament.',
    partBAnswers: ['Pisiform and hook of hamate', 'Hook of hamate', 'Pisiform'],
    explanation: 'The flexor retinaculum stretches medially from pisiform and hook of hamate to scaphoid tubercle and trapezium laterally.',
  },
  {
    plateKey: 'plate_carpal_tunnel',
    pinIndex: 1,
    topicKey: 'forearm',
    difficulty: 'easy',
    tags: ['upper-limb', 'wrist', 'carpal-tunnel'],
    stem: 'Examine Plate IV demonstrating the contents inside the carpal tunnel.',
    partAPrompt: 'Identify the compressed nerve lying directly beneath the retinaculum marked 2.',
    partAAnswers: ['Median nerve'],
    partBPrompt: 'Which intrinsic hand muscle group wastes in chronic compression here?',
    partBAnswers: ['Thenar muscles', 'Thenar eminence'],
    explanation: 'The median nerve is compressed in carpal tunnel syndrome, sparing the palmar cutaneous branch (which passes superficial) but causing thenar wasting.',
  },
  {
    plateKey: 'plate_carpal_tunnel',
    pinIndex: 2,
    topicKey: 'forearm',
    difficulty: 'hard',
    tags: ['upper-limb', 'wrist', 'guyon-canal'],
    stem: 'Examine Plate IV showing the neurovascular structures passing superficial on the ulnar side.',
    partAPrompt: 'Identify the anatomical tunnel containing these structures marked 3.',
    partAAnswers: ['Guyon canal', 'Ulnar canal'],
    partBPrompt: 'Name the nerve traversing this canal.',
    partBAnswers: ['Ulnar nerve'],
    explanation: 'Guyon canal lies between the pisiform and hook of hamate superficial to the flexor retinaculum, transmitting the ulnar nerve and ulnar artery.',
  },
  // Plate V: Palmar Hand & Arterial Arches (3 questions)
  {
    plateKey: 'plate_palmar_hand',
    pinIndex: 0,
    topicKey: 'forearm',
    difficulty: 'easy',
    tags: ['upper-limb', 'hand', 'muscles'],
    stem: 'Examine Plate V depicting the palmar aspect of the right hand.',
    partAPrompt: 'Identify the lateral muscular eminence at the base of the thumb marked 1.',
    partAAnswers: ['Thenar eminence', 'Thenar muscles'],
    partBPrompt: 'Which recurrent nerve branch innervates these muscles?',
    partBAnswers: ['Recurrent branch of median nerve', 'Median nerve'],
    explanation: 'Abductor pollicis brevis, flexor pollicis brevis, and opponens pollicis form the thenar eminence, supplied by the recurrent branch of the median nerve.',
  },
  {
    plateKey: 'plate_palmar_hand',
    pinIndex: 1,
    topicKey: 'forearm',
    difficulty: 'medium',
    tags: ['upper-limb', 'hand', 'arteries'],
    stem: 'Examine Plate V showing the arterial supply of the palm.',
    partAPrompt: 'Identify the superficial arterial arcade marked 2.',
    partAAnswers: ['Superficial palmar arch'],
    partBPrompt: 'Which forearm artery provides its main contribution?',
    partBAnswers: ['Ulnar artery'],
    explanation: 'The superficial palmar arch is primarily formed by the continuation of the ulnar artery and completed laterally by the superficial palmar branch of the radial artery.',
  },
  {
    plateKey: 'plate_palmar_hand',
    pinIndex: 2,
    topicKey: 'forearm',
    difficulty: 'medium',
    tags: ['upper-limb', 'hand', 'muscles'],
    stem: 'Examine Plate V illustrating the medial palmar compartment.',
    partAPrompt: 'Identify the medial muscular group acting on the little finger marked 3.',
    partAAnswers: ['Hypothenar eminence', 'Hypothenar muscles'],
    partBPrompt: 'Which spinal cord root level primarily supplies all intrinsic hand muscles?',
    partBAnswers: ['T1', 'C8 and T1'],
    explanation: 'All hypothenar muscles are innervated by the deep branch of the ulnar nerve (C8-T1; T1 dominates fine intrinsic hand control).',
  },
  // Plate VI: Anterior Heart & Coronary Vessels (3 questions)
  {
    plateKey: 'plate_anterior_heart',
    pinIndex: 0,
    topicKey: 'heart',
    difficulty: 'easy',
    tags: ['thorax', 'heart', 'great-vessels'],
    stem: 'Examine Plate VI showing the sternocostal surface of the heart.',
    partAPrompt: 'Identify the great vessel exiting the left ventricle marked 1.',
    partAAnswers: ['Ascending aorta', 'Aorta'],
    partBPrompt: 'Which aortic sinuses give rise to the coronary arteries?',
    partBAnswers: ['Anterior and left posterior aortic sinuses', 'Left and right aortic sinuses', 'Aortic sinuses'],
    explanation: 'The right and left coronary arteries arise from the right (anterior) and left (left posterior) aortic sinuses just above the aortic valve.',
  },
  {
    plateKey: 'plate_anterior_heart',
    pinIndex: 1,
    topicKey: 'heart',
    difficulty: 'medium',
    tags: ['thorax', 'heart', 'coronary'],
    stem: 'Examine Plate VI depicting the arterial supply along the anterior interventricular groove.',
    partAPrompt: 'Identify the coronary artery descending in this groove marked 2.',
    partAAnswers: ['Left anterior descending artery', 'LAD', 'Anterior interventricular artery'],
    partBPrompt: 'Name the cardiac vein accompanying this artery.',
    partBAnswers: ['Great cardiac vein'],
    explanation: 'The anterior interventricular branch (LAD) of the left coronary artery runs with the great cardiac vein toward the apex of the heart.',
  },
  {
    plateKey: 'plate_anterior_heart',
    pinIndex: 2,
    topicKey: 'heart',
    difficulty: 'easy',
    tags: ['thorax', 'heart', 'chambers'],
    stem: 'Examine Plate VI showing the right border of the heart.',
    partAPrompt: 'Identify the chamber forming the entire right border of the heart marked 3.',
    partAAnswers: ['Right atrium'],
    partBPrompt: 'Name the muscular ridge dividing its smooth and rough internal walls.',
    partBAnswers: ['Crista terminalis', 'Terminal crest'],
    explanation: 'The right atrium forms the right cardiac silhouette; internally the crista terminalis separates the smooth sinus venarum from musculi pectinati.',
  },
  // Plate VII: Heart Valves & Great Vessel Roots (3 questions)
  {
    plateKey: 'plate_posterior_heart',
    pinIndex: 0,
    topicKey: 'heart',
    difficulty: 'medium',
    tags: ['thorax', 'heart', 'valves'],
    stem: 'Examine Plate VII looking down onto the fibrous skeleton of the heart (atria removed).',
    partAPrompt: 'Identify the central three-cusp semilunar valve marked 1.',
    partAAnswers: ['Aortic valve'],
    partBPrompt: 'At which intercostal space on the right sternal border is it best auscultated?',
    partBAnswers: ['Right second intercostal space', '2nd right intercostal space'],
    explanation: 'The aortic valve sits centrally within the cardiac fibrous skeleton and is auscultated in the 2nd right intercostal space at the sternal border.',
  },
  {
    plateKey: 'plate_posterior_heart',
    pinIndex: 1,
    topicKey: 'heart',
    difficulty: 'easy',
    tags: ['thorax', 'heart', 'valves'],
    stem: 'Examine Plate VII showing the left atrioventricular orifice.',
    partAPrompt: 'Identify the bicuspid valve marked 2.',
    partAAnswers: ['Mitral valve', 'Bicuspid valve', 'Left atrioventricular valve'],
    partBPrompt: 'At which anatomical landmark is its murmur best heard?',
    partBAnswers: ['Cardiac apex', 'Left 5th intercostal space midclavicular line', 'Apex beat'],
    explanation: 'The mitral valve is the only bicuspid valve and is auscultated over the cardiac apex in the left 5th intercostal space, midclavicular line.',
  },
  {
    plateKey: 'plate_posterior_heart',
    pinIndex: 2,
    topicKey: 'heart',
    difficulty: 'medium',
    tags: ['thorax', 'heart', 'valves'],
    stem: 'Examine Plate VII showing the right atrioventricular orifice.',
    partAPrompt: 'Identify the valve guarding this orifice marked 3.',
    partAAnswers: ['Tricuspid valve', 'Right atrioventricular valve'],
    partBPrompt: 'Name the fibrous cords anchoring its cusps to papillary muscles.',
    partBAnswers: ['Chordae tendineae', 'Tendinous cords'],
    explanation: 'Chordae tendineae prevent prolapse of the tricuspid leaflets into the right atrium during ventricular systole.',
  },
  // Plate VIII: Superior Mediastinum & Aortic Arch (3 questions)
  {
    plateKey: 'plate_mediastinum',
    pinIndex: 0,
    topicKey: 'heart',
    difficulty: 'medium',
    tags: ['thorax', 'mediastinum', 'aorta'],
    stem: 'Examine Plate VIII showing the superior mediastinum after removal of the manubrium.',
    partAPrompt: 'Identify the midline cartilaginous airway marked 1.',
    partAAnswers: ['Trachea'],
    partBPrompt: 'At which sternal landmark level does it bifurcate into main bronchi?',
    partBAnswers: ['Sternal angle', 'Angle of Louis', 'T4-T5 vertebral level'],
    explanation: 'The trachea bifurcates at the carina opposite the sternal angle (T4/T5 intervertebral disc level).',
  },
  {
    plateKey: 'plate_mediastinum',
    pinIndex: 1,
    topicKey: 'heart',
    difficulty: 'easy',
    tags: ['thorax', 'mediastinum', 'veins'],
    stem: 'Examine Plate VIII showing the large venous confluence on the right.',
    partAPrompt: 'Identify the vertical venous trunk formed by the brachiocephalic veins marked 2.',
    partAAnswers: ['Superior vena cava', 'SVC'],
    partBPrompt: 'Which unpaired posterior thoracic vein drains into its posterior aspect?',
    partBAnswers: ['Azygos vein'],
    explanation: 'The azygos vein arches over the root of the right lung to empty into the posterior wall of the superior vena cava.',
  },
  {
    plateKey: 'plate_mediastinum',
    pinIndex: 2,
    topicKey: 'heart',
    difficulty: 'hard',
    tags: ['thorax', 'mediastinum', 'nerves'],
    stem: 'Examine Plate VIII highlighting a cranial nerve looping beneath the aortic arch.',
    partAPrompt: 'Identify the nerve looping under the ligamentum arteriosum marked 3.',
    partAAnswers: ['Left recurrent laryngeal nerve'],
    partBPrompt: 'What clinical sign follows iatrogenic injury to this nerve?',
    partBAnswers: ['Hoarseness', 'Hoarseness of voice', 'Vocal fold paralysis'],
    explanation: 'The left recurrent laryngeal nerve hooks around the aortic arch lateral to the ligamentum arteriosum before ascending in the tracheoesophageal groove.',
  },
  // Plate IX: Medial Surface & Hilum of Lung (3 questions)
  {
    plateKey: 'plate_lung_hilum',
    pinIndex: 0,
    topicKey: 'lungs',
    difficulty: 'medium',
    tags: ['thorax', 'lungs', 'hilum'],
    stem: 'Examine Plate IX depicting the mediastinal surface and hilum of the left lung.',
    partAPrompt: 'Identify the superior-most vascular structure entering the left hilum marked 1.',
    partAAnswers: ['Left pulmonary artery', 'Pulmonary artery'],
    partBPrompt: 'Does this vessel carry oxygenated or deoxygenated blood?',
    partBAnswers: ['Deoxygenated blood', 'Deoxygenated'],
    explanation: 'In the left lung hilum, the pulmonary artery is the highest structure (hyparterial bronchus lies below it) and delivers deoxygenated blood from the right ventricle.',
  },
  {
    plateKey: 'plate_lung_hilum',
    pinIndex: 1,
    topicKey: 'lungs',
    difficulty: 'easy',
    tags: ['thorax', 'lungs', 'bronchus'],
    stem: 'Examine Plate IX showing the airway entering the lung root.',
    partAPrompt: 'Identify the thick-walled cartilage-supported tube marked 2.',
    partAAnswers: ['Main bronchus', 'Left main bronchus', 'Principal bronchus'],
    partBPrompt: 'Which main bronchus is wider, shorter, and more vertical?',
    partBAnswers: ['Right main bronchus'],
    explanation: 'The right main bronchus is shorter, wider, and more vertical than the left, making it the commonest site for aspirated foreign bodies.',
  },
  {
    plateKey: 'plate_lung_hilum',
    pinIndex: 2,
    topicKey: 'lungs',
    difficulty: 'medium',
    tags: ['thorax', 'lungs', 'hilum'],
    stem: 'Examine Plate IX highlighting the inferior-most vessels leaving the lung root.',
    partAPrompt: 'Identify the inferior vessel draining to the left atrium marked 3.',
    partAAnswers: ['Inferior pulmonary vein', 'Pulmonary vein'],
    partBPrompt: 'Name the double pleural fold extending inferiorly below this vessel.',
    partBAnswers: ['Pulmonary ligament'],
    explanation: 'The inferior pulmonary vein is the lowest structure in the lung hilum, immediately above the pulmonary ligament.',
  },
  // Plate X: Thoracic Wall & Intercostal Space (3 questions)
  {
    plateKey: 'plate_intercostal_space',
    pinIndex: 0,
    topicKey: 'thorax_wall',
    difficulty: 'medium',
    tags: ['thorax', 'thoracic-wall', 'intercostal'],
    stem: 'Examine Plate X depicting the costal groove beneath the upper rib.',
    partAPrompt: 'Identify the superior-most element of the VAN bundle marked 1.',
    partAAnswers: ['Posterior intercostal vein', 'Intercostal vein'],
    partBPrompt: 'Between which two intercostal muscle layers does this bundle travel?',
    partBAnswers: ['Internal and innermost intercostal muscles', 'Internal intercostal and innermost intercostal'],
    explanation: 'The neurovascular bundle lies in the costal groove in Vein-Artery-Nerve (VAN) order from superior to inferior between internal and innermost intercostal muscles.',
  },
  {
    plateKey: 'plate_intercostal_space',
    pinIndex: 1,
    topicKey: 'thorax_wall',
    difficulty: 'easy',
    tags: ['thorax', 'thoracic-wall', 'intercostal'],
    stem: 'Examine Plate X showing the middle element of the intercostal neurovascular bundle.',
    partAPrompt: 'Identify the arterial vessel marked 2.',
    partAAnswers: ['Posterior intercostal artery', 'Intercostal artery'],
    partBPrompt: 'From which major vessel do the lower nine pairs directly originate?',
    partBAnswers: ['Descending thoracic aorta', 'Thoracic aorta'],
    explanation: 'Posterior intercostal arteries for spaces 3-11 arise directly from the descending thoracic aorta (1st and 2nd arise from the supreme intercostal artery).',
  },
  {
    plateKey: 'plate_intercostal_space',
    pinIndex: 2,
    topicKey: 'thorax_wall',
    difficulty: 'easy',
    tags: ['thorax', 'thoracic-wall', 'procedures'],
    stem: 'Examine Plate X showing the inferior-most neurovascular structure above the lower rib.',
    partAPrompt: 'Identify the somatic nerve marked 3.',
    partAAnswers: ['Intercostal nerve'],
    partBPrompt: 'Where should a needle be inserted during thoracocentesis to avoid this bundle?',
    partBAnswers: ['Upper border of the lower rib', 'Superior border of rib below'],
    explanation: 'Thoracocentesis (pleural tap) is performed immediately above the upper border of the lower rib to avoid the VAN bundle sheltered in the costal groove above.',
  },
];

function newSeedId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
    : `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

export interface DemoSeedOutcome {
  alreadySeeded: boolean;
  courseId: string;
  courseName: string;
  imageCount: number;
  questionCount: number;
  assessmentId?: string;
}

export async function seedDemoAnatomySpotBank(actor: UserProfile): Promise<DemoSeedOutcome> {
  const existingCourses = await listCourses(false);
  const existingDemo = existingCourses.find(
    (c) => (c.code ?? '').toUpperCase() === 'ANAT 201' || c.name.includes('Upper Limb & Thorax')
  );

  if (existingDemo) {
    const qs = await listCourseQuestions(existingDemo.id);
    if (qs.length >= 30) {
      return {
        alreadySeeded: true,
        courseId: existingDemo.id,
        courseName: existingDemo.name,
        imageCount: 0,
        questionCount: qs.length,
      };
    }
  }

  const courseId = existingDemo?.id ?? newSeedId('crs');

  // 1. Create course first (so course doc exists before subcollection writes), then taxonomy tree
  if (!existingDemo) {
    await setDoc(doc(db, 'courses', courseId), {
      name: 'ANAT 201: Upper Limb & Thorax Anatomy',
      code: 'ANAT 201',
      description:
        'Regional gross anatomy and clinical spot identification covering brachial plexus, forearm & hand, mediastinum, heart valves, and thoracic wall.',
      status: 'active',
      enrolmentMode: 'open',
      rightsConfirmed: true,
      formatDefaults: { ...ASSESSMENT_TEMPLATES.standard_anatomy_spot.config },
      confusableTerms: ['ileum', 'ilium', 'ulna', 'ulnar', 'humerus', 'humeral', 'perineal', 'peroneal'],
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const existingNodes = existingDemo ? await listTaxonomyNodes(courseId, false) : [];
  const findExistingNodeId = (name: string) => existingNodes.find((n) => n.name === name)?.id;

  const rootUpperId = findExistingNodeId('Upper Limb') ?? newSeedId('node');
  const childBrachialId = findExistingNodeId('Axilla, Shoulder & Brachial Plexus') ?? newSeedId('node');
  const childForearmId = findExistingNodeId('Forearm, Wrist & Hand') ?? newSeedId('node');
  const rootThoraxId = findExistingNodeId('Thorax & Mediastinum') ?? newSeedId('node');
  const childHeartId = findExistingNodeId('Heart, Valves & Great Vessels') ?? newSeedId('node');
  const childLungsId = findExistingNodeId('Lungs & Hilum') ?? newSeedId('node');
  const childWallId = findExistingNodeId('Thoracic Wall & Intercostal Space') ?? newSeedId('node');

  const topicIdMap: Record<SpotQuestionBlueprint['topicKey'], string> = {
    brachial: childBrachialId,
    forearm: childForearmId,
    heart: childHeartId,
    lungs: childLungsId,
    thorax_wall: childWallId,
  };

  const taxonomyNodes = [
    { id: rootUpperId, name: 'Upper Limb', parentId: null, path: [], depth: 0, order: 0, label: 'Region' },
    { id: childBrachialId, name: 'Axilla, Shoulder & Brachial Plexus', parentId: rootUpperId, path: [rootUpperId], depth: 1, order: 0, label: 'Topic' },
    { id: childForearmId, name: 'Forearm, Wrist & Hand', parentId: rootUpperId, path: [rootUpperId], depth: 1, order: 1, label: 'Topic' },
    { id: rootThoraxId, name: 'Thorax & Mediastinum', parentId: null, path: [], depth: 0, order: 1, label: 'Region' },
    { id: childHeartId, name: 'Heart, Valves & Great Vessels', parentId: rootThoraxId, path: [rootThoraxId], depth: 1, order: 0, label: 'Topic' },
    { id: childLungsId, name: 'Lungs & Hilum', parentId: rootThoraxId, path: [rootThoraxId], depth: 1, order: 1, label: 'Topic' },
    { id: childWallId, name: 'Thoracic Wall & Intercostal Space', parentId: rootThoraxId, path: [rootThoraxId], depth: 1, order: 2, label: 'Topic' },
  ];

  const existingNodeIds = new Set(existingNodes.map((n) => n.id));
  const missingNodes = taxonomyNodes.filter((n) => !existingNodeIds.has(n.id));
  if (missingNodes.length > 0) {
    const batchNodes = writeBatch(db);
    for (const n of missingNodes) {
      batchNodes.set(doc(db, 'courses', courseId, 'nodes', n.id), {
        name: n.name,
        parentId: n.parentId,
        path: n.path,
        depth: n.depth,
        order: n.order,
        label: n.label,
        status: 'active',
        questionCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batchNodes.commit();
  }

  // 2. Generate 10 sharp-processed anatomical atlas plates on the server
  const user = auth.currentUser;
  if (!user) throw new Error('Not authenticated');
  const token = await user.getIdToken();

  const imgRes = await apiFetch('/api/admin/seed-demo-images', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ courseId }),
  });
  if (!imgRes.ok) {
    const err = (await imgRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Demo image generation failed (${imgRes.status})`);
  }
  const { images: generatedImages } = (await imgRes.json()) as { images: SeededImageMeta[] };

  // Register the 10 image docs (refCount: 0 first to satisfy Firestore create invariant)
  const batchImages = writeBatch(db);
  const plateByKey = new Map<string, SeededImageMeta>();
  for (const img of generatedImages) {
    plateByKey.set(img.key, img);
    batchImages.set(doc(db, 'images', img.imageId), {
      courseId,
      originalPath: img.originalPath,
      variants: img.variants,
      width: img.width,
      height: img.height,
      bytes: img.bytes,
      mime: img.mime,
      sha256: img.sha256,
      phash: img.phash,
      source: { type: 'manual' },
      rights: {
        ownerOrSource: img.ownerOrSource,
        licence: img.licence,
        permissionStatus: 'granted',
        attribution: img.attribution,
      },
      refCount: 0,
      status: 'active',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  await batchImages.commit();

  // 3. Create 30 Approved 2-part Spot Questions + immutable v1 + answerKeys
  const batchQuestions = writeBatch(db);
  const nowIso = new Date().toISOString();
  const createdQuestionIds: string[] = [];
  const imageRefCounts = new Map<string, number>();
  const nodeQuestionCounts = new Map<string, number>();

  for (const bp of SPOT_QUESTION_BLUEPRINTS) {
    const plate = plateByKey.get(bp.plateKey);
    if (!plate) continue;
    const pin = plate.pins[bp.pinIndex] ?? { label: '1', x: 0.5, y: 0.5 };
    const nodeId = topicIdMap[bp.topicKey];
    const qId = newSeedId('q');
    createdQuestionIds.push(qId);

    imageRefCounts.set(plate.imageId, (imageRefCounts.get(plate.imageId) ?? 0) + 1);
    nodeQuestionCounts.set(nodeId, (nodeQuestionCounts.get(nodeId) ?? 0) + 1);

    batchQuestions.set(doc(db, 'questions', qId), {
      courseId,
      nodeIds: [nodeId],
      format: 'spot',
      currentVersion: 1,
      publishedVersion: null,
      status: 'approved',
      difficulty: bp.difficulty,
      tags: bp.tags,
      stemPreview: bp.stem.slice(0, 280),
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batchQuestions.set(doc(db, 'questions', qId, 'versions', '1'), {
      version: 1,
      stem: bp.stem,
      imageIds: [plate.imageId],
      annotations: [
        {
          id: `ann_${qId}_1`,
          imageId: plate.imageId,
          type: 'pin',
          label: pin.label,
          x: pin.x,
          y: pin.y,
        },
      ],
      parts: [
        { key: 'A', label: 'Part A', prompt: bp.partAPrompt, marks: 1 },
        { key: 'B', label: 'Part B', prompt: bp.partBPrompt, marks: 1 },
      ],
      explanation: bp.explanation,
      changeNote: 'Seeded approved anatomical spot bank item',
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
    });

    batchQuestions.set(doc(db, 'answerKeys', `${qId}_1`), {
      questionId: qId,
      version: 1,
      courseId,
      parts: {
        A: {
          mode: 'any_of',
          accepted: bp.partAAnswers.map((txt) => ({
            text: txt,
            normalised: normaliseAnswerText(txt),
            typoTolerance: 0,
            origin: 'admin',
            approvedBy: actor.uid,
            approvedAt: nowIso,
          })),
        },
        B: {
          mode: 'any_of',
          accepted: bp.partBAnswers.map((txt) => ({
            text: txt,
            normalised: normaliseAnswerText(txt),
            typoTolerance: 0,
            origin: 'admin',
            approvedBy: actor.uid,
            approvedAt: nowIso,
          })),
        },
      },
      markingVersion: 1,
      updatedAt: serverTimestamp(),
    });
  }

  for (const [imgId, count] of imageRefCounts.entries()) {
    batchQuestions.update(doc(db, 'images', imgId), {
      refCount: increment(count),
      updatedAt: serverTimestamp(),
    });
  }
  for (const [nId, count] of nodeQuestionCounts.entries()) {
    batchQuestions.update(doc(db, 'courses', courseId, 'nodes', nId), {
      questionCount: increment(count),
      updatedAt: serverTimestamp(),
    });
  }
  await batchQuestions.commit();

  // 4. Seed default Cohort + Draft Standard 30-Question Anatomy Spot Test
  const cohortId = newSeedId('coh');
  const assessmentId = newSeedId('asm');
  const stdConfig = { ...ASSESSMENT_TEMPLATES.standard_anatomy_spot.config };

  const batchMeta = writeBatch(db);
  batchMeta.set(doc(db, 'cohorts', cohortId), {
    courseId,
    name: '2026 MBChB Year 2',
    academicYear: '2026',
    status: 'active',
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batchMeta.set(doc(db, 'assessments', assessmentId), {
    courseId,
    title: 'Standard 30-Question Anatomy Spot Test (End-of-Block)',
    description:
      'Official 30-station timed spot test covering Upper Limb and Thorax. 45 seconds per station, 2 parts per station (60 marks total), forward-only navigation.',
    templateId: 'standard_anatomy_spot',
    status: 'draft',
    selectionMode: 'fixed',
    questionIds: createdQuestionIds,
    questionCount: createdQuestionIds.length,
    totalMarks: createdQuestionIds.length * stdConfig.partsPerQuestion * stdConfig.marksPerPart,
    cohortIds: [cohortId],
    openAt: null,
    closeAt: null,
    config: stdConfig,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await batchMeta.commit();

  await writeAuditLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'demo.seed_anatomy_bank',
    targetType: 'course',
    targetId: courseId,
    after: {
      imageCount: generatedImages.length,
      questionCount: createdQuestionIds.length,
      cohortId,
      assessmentId,
    },
  });

  await syncAnswerKeysToServer(courseId, createdQuestionIds).catch(() => undefined);

  return {
    alreadySeeded: false,
    courseId,
    courseName: 'ANAT 201: Upper Limb & Thorax Anatomy',
    imageCount: generatedImages.length,
    questionCount: createdQuestionIds.length,
    assessmentId,
  };
}
