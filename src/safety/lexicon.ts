/**
 * Medical events in the words people use for them. One line is one event: the coded wording, then other ways to
 * say it, then after `>` the signs that event explains on its own, so they are not reported as left out.
 * A star stands for any ending. Coded wordings are ones that appear in the public FDA data.
 */
const EVENTS = `
Nausea = nauseous | nauseated | felt sick | feeling sick | queasy | queasiness | sick to * stomach
Vomiting = vomit* | threw up | throwing up | being sick | was sick | emesis
Diarrhoea = diarrhea | loose stool* | loose motion* | watery stool* | the runs | loose bowel*
Constipation = constipated | bowels blocked | bunged up | not been to the toilet | had not opened * bowels
Abdominal pain = stomach pain* | belly pain | tummy pain | stomach ache | stomach cramp* | abdominal cramp* | tummy ache | pain in * abdomen | pain in * stomach | epigastric pain | abdominal discomfort | upper abdominal pain | Abdominal pain upper
Dyspepsia = indigestion | heartburn | acid reflux
Decreased appetite = loss of appetite | poor appetite | no appetite | off * food | anorexia | not eating
Dry mouth = mouth was dry | dryness of the mouth
Stomatitis = mouth ulcer* | mouth sore* | sore mouth | oral ulcer* | mucositis | Mouth ulceration | aphthous ulcer*
Dysphagia = difficulty swallowing | trouble swallowing | could not swallow
Dysgeusia = metallic taste | taste disturbance | altered taste | loss of taste | bad taste | Ageusia | could not taste
Gastrointestinal haemorrhage = gastrointestinal bleed* | GI bleed* | gastric bleed* | stomach bleed* | upper GI haemorrhage | gastrointestinal hemorrhage | bleeding ulcer | Upper gastrointestinal haemorrhage | Gastric haemorrhage > Melaena, Haematemesis, Anaemia, Haemoglobin decreased, Abdominal pain, Dizziness, Fatigue, Shock, Syncope, Haemorrhage
Melaena = melena | black stool* | tarry stool* | black tarry | black motions
Gastric ulcer = gastric ulcer | stomach ulcer | peptic ulcer | Peptic ulcer | duodenal ulcer | Duodenal ulcer > Abdominal pain, Dyspepsia, Nausea
Oesophageal ulcer = oesophageal ulcer* | esophageal ulcer* | Oesophagitis ulcerative > Dysphagia, Dyspepsia, Chest pain, Odynophagia
Optic neuropathy = optic neuropathy | optic neuritis | Optic neuritis > Vision blurred, Visual impairment, Visual acuity reduced
Haematemesis = hematemesis | vomit* blood | threw up blood | coffee-ground*
Haematochezia = blood in * stool* | bloody stool* | rectal bleeding | Rectal haemorrhage | bloody diarrh*
Pancreatitis = pancreatitis acute | Pancreatitis acute | acute pancreatitis > Abdominal pain, Vomiting, Nausea, Lipase increased, Amylase increased
Colitis = colitis* | inflamed bowel > Diarrhoea, Abdominal pain, Haematochezia
Hepatitis = liver inflammation | Drug-induced liver injury | drug-induced liver injury | drug induced liver injury | liver injury | Liver injury | Hepatotoxicity | hepatotoxic* | Hepatitis acute | toxic hepatitis | Hepatitis cholestatic | cholestatic hepatitis | Hepatocellular injury | hepatocellular injury | liver damage > Jaundice, Hepatic enzyme increased, Fatigue, Nausea, Chromaturia, Pruritus, Decreased appetite, Abdominal pain, Blood bilirubin increased, Vomiting
Hepatic failure = liver failure | hepatic failure | Acute hepatic failure | fulminant hepat* > Jaundice, Hepatic enzyme increased, Hepatic encephalopathy, Confusional state, Coagulopathy, Hepatitis, Fatigue, Blood bilirubin increased
Jaundice = jaundiced | yellow skin | yellow eyes | skin * yellow | eyes * yellow | icterus | icteric | turned yellow | gone yellow | went yellow | yellowing > Chromaturia, Blood bilirubin increased
Chromaturia = dark urine | urine * dark | brown urine | tea-colou* urine | cola-colou* urine
Hepatic enzyme increased = raised liver enzymes | elevated liver enzymes | liver enzymes * raised | liver enzymes * elevated | abnormal liver function* | deranged LFT* | raised LFT* | deranged liver function* | Alanine aminotransferase increased | Aspartate aminotransferase increased | Transaminases increased | transaminitis | raised transaminases | elevated transaminases | raised ALT | elevated ALT | Liver function test abnormal | Liver function test increased | liver tests * abnormal | liver function tests * abnormal
Rash = skin eruption | red spots | came out in spots | exanthem* | eruption | Rash maculo-papular | maculopapular | maculo-papular | Rash erythematous | erythematous rash | Drug eruption | drug eruption | morbilliform | red blotches | blotchy skin | Rash pruritic | itchy rash | skin reaction
Urticaria = hives | wheals | nettle rash | nettle-rash | urticarial | welts > Pruritus, Rash, Erythema
Pruritus = itch* | pruritic
Erythema = redness | reddening | red skin | erythematous
Alopecia = hair loss | losing * hair | hair * falling out | hair fell out | lost * hair | thinning hair
Photosensitivity reaction = photosensitiv* | sunburn* | burned in the sun > Erythema, Rash
Stevens-Johnson syndrome = Stevens Johnson | SJS | Toxic epidermal necrolysis | toxic epidermal necrolysis | SJS/TEN > Rash, Blister, Stomatitis, Pyrexia, Skin exfoliation, Conjunctivitis, Erythema, Dysphagia, Malaise, Pain of skin
Drug reaction with eosinophilia and systemic symptoms = drug-induced hypersensitivity syndrome | DIHS | DRESS | DRESS syndrome | drug reaction with eosinophilia > Rash, Pyrexia, Lymphadenopathy, Hepatic enzyme increased, Eosinophilia, Hepatitis, Swelling face, Pruritus
Blister = blisters | blistering | blistered | a blister | bullae | bullous
Skin exfoliation = skin peel* | peeling skin | peeling of the skin | skin was peeling | desquamation | skin came off
Angioedema = angio-oedema | angioneurotic oedema | swelling of the lips | swollen lips | lip swelling | Lip swelling | lips * swollen | lips swelled | lips * swelled | tongue swelling | swollen tongue | tongue * swollen | swelling of the tongue | Swollen tongue | swelling of * tongue | swelling of * lips | throat swelling | tongue swelled > Swelling face, Dyspnoea, Dysphagia, Swelling, Dysphonia, Throat tightness, Urticaria, Oedema
Swelling face = facial swelling | swollen face | face * swollen | face swelled | face * swelled | facial oedema | facial edema | puffy face | face * puffy | Face oedema
Throat tightness = tightness in * throat | throat * tight | throat closing | throat was closing | tight throat
Anaphylactic reaction = anaphyla* | Anaphylactic shock | Anaphylaxis | severe allergic reaction | anaphylactoid > Urticaria, Rash, Hypotension, Dyspnoea, Wheezing, Angioedema, Swelling face, Pruritus, Flushing, Throat tightness, Tachycardia, Loss of consciousness, Syncope, Vomiting, Bronchospasm, Dizziness, Erythema, Cardiac arrest, Shock, Nausea, Hypersensitivity, Chest discomfort, Abdominal pain, Heart rate increased, Feeling abnormal, Oxygen saturation decreased, Stridor, Hyperhidrosis, Swelling, Presyncope, Pallor
Hypersensitivity = allergic reaction | allergy | hypersensitivity reaction | allergic response > Rash, Urticaria, Pruritus, Swelling face, Erythema, Dyspnoea, Flushing, Swelling, Angioedema
Flushing = flushed | hot flush* | hot flash* | Hot flush
Hyperhidrosis = sweating | sweats | profuse sweat* | perspir* | clammy | sweaty | sweated | Night sweats | drenched in sweat
Dyspnoea = dyspnea | short of breath | shortness of breath | breathless* | difficulty breathing | trouble breathing | could not breathe | couldn't breathe | struggl* to breathe | difficulty in breathing | breathing difficult* | hard to breathe | difficulties breathing | respiratory distress | laboured breathing | Respiratory distress
Wheezing = wheez*
Bronchospasm = bronchospas* | Asthma | asthma attack > Wheezing, Dyspnoea, Cough, Chest discomfort, Oxygen saturation decreased
Cough = cough* | tickly cough
Oropharyngeal pain = sore throat | throat pain | painful throat
Epistaxis = nosebleed* | nose bleed* | bleeding from the nose | nasal bleed*
Dysphonia = hoarse* | lost * voice
Interstitial lung disease = pneumonitis | Pneumonitis | interstitial pneumon* | interstitial lung > Cough, Dyspnoea, Hypoxia, Pyrexia, Oxygen saturation decreased
Pneumonia = pneumonia | chest infection | lung infection | Lower respiratory tract infection | lower respiratory tract infection > Cough, Pyrexia, Dyspnoea, Hypoxia, Chills, Malaise, Oxygen saturation decreased
Pulmonary embolism = lung clot | clot* on * lung* | clot* in * lung* | pulmonary embol* | blood clot in * lung* > Dyspnoea, Chest pain, Haemoptysis, Oxygen saturation decreased, Tachycardia
Haemoptysis = hemoptysis | cough* up blood | cough* blood
Hypoxia = hypoxi* | hypoxaem*
Oxygen saturation decreased = low oxygen | oxygen saturation* fell | oxygen saturation* dropped | desaturat* | saturation* of 8* | oxygen levels * low
Respiratory depression = respiratory depression | slow breathing | shallow breathing | breathing * shallow | breathing * slow
Respiratory failure = respiratory failure | Acute respiratory failure > Dyspnoea, Hypoxia, Oxygen saturation decreased
Chest pain = pain in * chest | chest pains | retrosternal pain | chest * hurt*
Chest discomfort = chest tightness | tight chest | tightness in * chest | chest * tight | pressure in * chest | tightness of * chest
Myocardial infarction = heart attack | Acute myocardial infarction | myocardial infarct* | STEMI | NSTEMI | MI > Chest pain, Chest discomfort, Dyspnoea, Hyperhidrosis, Troponin increased, Nausea, Pain in extremity
Cardiac arrest = heart stopped | cardiorespiratory arrest | cardiac arrest | Cardio-respiratory arrest | asystole
Cardiac failure = heart failure | cardiac failure | Cardiac failure congestive | decompensated heart failure > Dyspnoea, Oedema peripheral, Fatigue, Weight increased, Cough
Myocarditis = myocarditis > Chest pain, Troponin increased, Dyspnoea, Palpitations
Atrial fibrillation = atrial fibrillation | AFib | irregular heartbeat | irregular pulse > Palpitations, Tachycardia, Heart rate increased, Dyspnoea
Electrocardiogram QT prolonged = QT prolong* | prolonged QT* | QTc prolong* | QTc of 5* | long QT | QTc interval
Torsade de pointes = torsade* > Syncope, Electrocardiogram QT prolonged, Ventricular tachycardia, Loss of consciousness, Palpitations, Dizziness
Ventricular tachycardia = ventricular tachycardia > Palpitations, Syncope
Tachycardia = racing heart | heart racing | heart * racing | fast heart* | rapid heart* | rapid pulse | fast pulse | Heart rate increased
Bradycardia = slow heart* | slow pulse | pulse * slow | Heart rate decreased | heart rate dropped | heart rate fell | slow pulse | slowing of the pulse | slow heart* | pulse * slow > Dizziness, Syncope, Fatigue, Presyncope
Palpitations = palpitation* | heart fluttering | heart * pounding | pounding heart | heart * thumping | thumping heart | heart fluttered | racing heart | heart racing | heart * racing | pounding heart | heart * pounding
Hypotension = low blood pressure | blood pressure dropped | blood pressure fell | blood pressure * low | hypotensive | Blood pressure decreased | drop in blood pressure | fall in blood pressure | Orthostatic hypotension | postural hypotension | orthostatic hypotension > Dizziness, Presyncope, Syncope
Hypertension = high blood pressure | raised blood pressure | Blood pressure increased | elevated blood pressure | blood pressure * high | hypertensive | blood pressure * raised | Hypertensive crisis | hypertensive crisis > Headache
Shock = circulatory shock | in shock | shocked state | haemorrhagic shock | septic shock
Deep vein thrombosis = DVT | clot in * leg | clot in * calf | blood clot in * leg | deep venous thrombosis | leg clot | deep-vein thrombosis > Peripheral swelling, Pain in extremity, Oedema peripheral, Swelling
Oedema peripheral = swollen ankle* | ankle* swollen | ankle* swelled | ankle swelling | ankle oedema | ankle edema | leg swelling | swollen legs | legs * swollen | swollen feet | feet * swollen | feet swelled | peripheral oedema | peripheral edema | pitting oedema | swelling of * ankles | swelling of * legs | swelling of * feet | swelling in * ankles | swelling in * legs | Peripheral swelling | Oedema | pedal oedema | fluid retention | Fluid retention | Joint swelling
Cerebrovascular accident = stroke | Ischaemic stroke | ischaemic stroke | ischemic stroke | cerebral infarct* | Cerebral infarction > Hemiparesis, Dysarthria, Aphasia, Facial paralysis, Muscular weakness, Hypoaesthesia, Confusional state, Headache
Cerebral haemorrhage = brain bleed* | bleed* on the brain | bleed* in the brain | intracranial h* | intracerebral h* | Haemorrhage intracranial | cerebral haemorrhage | subdural | Subdural haematoma | cerebral hemorrhage | haemorrhagic stroke | intracerebral bleed* | brain bleed* | intracranial bleed* | bleed* in * brain | intracranial haemorrhage | bleed on the brain > Headache, Confusional state, Hemiparesis, Loss of consciousness, Vomiting, Aphasia, Coma, Somnolence, Depressed level of consciousness, Haemorrhage, Syncope, Loss of consciousness, Headache, Cerebrovascular accident
Hemiparesis = one-sided weakness | weakness * one side | weakness of the left | weakness of the right | hemipar* | hemipleg* | weakness on * left | weakness on * right
Seizure = fit* on the floor | had a fit | had fits | convuls* | seizure* | Generalised tonic-clonic seizure | tonic-clonic | epileptic fit | Epilepsy | Status epilepticus > Loss of consciousness, Tongue biting, Postictal state, Confusional state, Tremor
Headache = head ache* | headache* | pounding head | head * pounding
Migraine = migraine* > Headache, Nausea, Photophobia
Dizziness = dizzy | light-headed* | lightheaded* | light headed* | giddy | giddiness | woozy | head * spinning
Vertigo = vertigo | room * spinning | spinning sensation > Gait disturbance, Balance disorder, Dizziness
Syncope = fainted | fainting | faints | a faint | passed out | blacked out | blackout | collapsed | Loss of consciousness | lost consciousness | loss of consciousness | unconscious | syncop* > Dizziness, Presyncope
Presyncope = near-faint* | nearly fainted | almost fainted | near faint* | presyncop* | felt faint
Coma = comatose | coma
Somnolence = drows* | sleepy | sleepiness | sedated | Sedation | sedation | sleeping all day | could not stay awake | Lethargy | letharg*
Insomnia = could not sleep | couldn't sleep | unable to sleep | trouble sleeping | sleepless* | not sleeping | cannot sleep | poor sleep | awake all night | lies awake | lay awake | cannot sleep | could not sleep | awake until | not sleeping
Fatigue = tired* | exhaust* | worn out | no energy | lack of energy | fatigued
Asthenia = weakness | feeling weak | felt weak | very weak
Malaise = unwell | generally unwell | felt ill | feeling ill | under the weather
Confusional state = confus* | disorient* | muddled | Delirium | delirious | delirium | Disorientation | incoherent | confusion | confusedly | muddled
Hallucination = who were not there | that were not there | who was not there | seeing things | hallucinat* | saw people * not there | seeing people * not there | people who were not there | seeing things | saw things | hearing voices | heard voices | Hallucination, visual
Depression = depress* | low mood | mood * low | Depressed mood
Anxiety = anxious | panic attack* | panicky | Panic attack
Agitation = agitat* | restless* | Restlessness
Suicidal ideation = suicidal | suicidal thoughts | thoughts of suicide | thoughts of ending | wanted to end * life | thoughts of self-harm | wanting to die
Suicide attempt = suicide attempt | attempted suicide | tried to end * life | took an overdose deliberately | tried to take * own life > Overdose
Tremor = trembl* | shaking hands | shaky hands | hands * shaking | hands * shake | tremul* | hands shook
Akathisia = akathisia > Agitation
Dystonia = dystoni* | oculogyric | neck twisted
Paraesthesia = pins and needles | tingl* | paresthesia*
Hypoaesthesia = numb | numbness | loss of sensation | hypoesthesia
Neuropathy peripheral = peripheral neuropathy | neuropath* > Paraesthesia, Hypoaesthesia, Pain in extremity
Memory impairment = memory loss | forgetful* | memory problems | poor memory | Amnesia | amnesia
Serotonin syndrome = serotonin syndrome | serotonin toxicity > Agitation, Tremor, Hyperhidrosis, Pyrexia, Clonus, Tachycardia, Confusional state, Diarrhoea, Hyperreflexia, Muscle rigidity
Neuroleptic malignant syndrome = neuroleptic malignant | NMS > Pyrexia, Muscle rigidity, Confusional state, Tachycardia, Blood creatine phosphokinase increased, Hyperhidrosis
Tinnitus = high whine | whine * ear* | whistle * ear* | ringing in * ear* | ringing ear* | ears * ringing | buzzing in * ear* | ears * buzzing | whistling in * ear*
Deafness = hearing loss | loss of hearing | hard of hearing | lost * hearing | Hypoacusis | hearing * reduced | reduced hearing | Hearing loss
Ear pain = earache | sore ear | ear ache | pain in * ear*
Vision blurred = blurred vision | blurry vision | vision * blurred | vision * blurry | blurring of vision | blurry | sight * blurry | blurred sight | hazy vision
Visual impairment = visual disturbance* | trouble seeing | poor vision | visual changes | Visual acuity reduced
Blindness = lost * sight | loss of vision | loss of sight | went blind | gone blind | Sudden visual loss | visual loss | lost * vision
Dry eye = dry eyes | eyes * dry
Conjunctivitis = conjunctivitis | red eye* | Ocular hyperaemia | pink eye
Glaucoma = angle closure | angle-closure | Angle closure glaucoma > Eye pain, Vision blurred, Headache
Eye pain = pain in * eye* | sore eyes | eyes hurt | painful eye*
Myalgia = muscle pain* | muscle ache* | aching muscles | muscles ache* | sore muscles | muscular pain | muscle soreness | muscles * ach* | pain in * muscles | aching legs | thigh pain | muscular pain* | pain in the muscles of the legs | pain in his muscles | aching thighs | aching shoulders
Muscle spasms = cramp* in * leg* | leg cramp* | calf cramp* | muscle cramp* | muscle spasm* | night cramps | cramps in * calves
Muscular weakness = muscle weakness | weak muscles | weak legs | legs * weak | limb weakness | proximal weakness
Rhabdomyolysis = rhabdo* | muscle breakdown > Myalgia, Muscular weakness, Chromaturia, Blood creatine phosphokinase increased, Fatigue, Renal impairment, Acute kidney injury, Pain
Blood creatine phosphokinase increased = raised CK | elevated CK | CK * raised | creatine kinase * raised | creatine kinase * elevated | elevated creatine kinase | raised creatine kinase
Arthralgia = joint pain* | painful joints | aching joints | joints ache* | sore joints | joint ache* | pain in * joints | knee pain
Back pain = backache | sore back | pain in * back | lower back pain
Pain in extremity = leg pain | arm pain | sore leg* | pain in * leg* | pain in * arm* | sore arm | foot pain | painful foot | calf pain
Tendon rupture = ruptured * tendon | tendon * ruptur* | Achilles * rupture | snapped * tendon | torn tendon | tendon snapped | rupture of * Achilles | rupture of * tendon > Pain in extremity, Tendonitis, Peripheral swelling
Tendonitis = tendinitis | tendon pain | tendinopathy | inflamed tendon | Tendon pain | tendon* painful | painful * tendon | sore * tendon | swollen * tendon
Fall = fell over | fell down | had a fall | a fall | tripped | had falls | several falls | repeated falls | fell in | fell down | fell over | fell at | fell on | fell and | tripped | stumbled | had a fall > Gait disturbance
Fracture = broke * wrist | broke * arm | broke * hip | broke * leg | broke * ankle | fractur* | broken hip | broke * hip | broken wrist | broke * wrist | broken arm | Hip fracture | Femur fracture | Wrist fracture > Fall, Pain
Osteonecrosis of jaw = osteonecrosis | jaw necrosis | exposed jaw bone > Pain in jaw
Gout = gout*
Acute kidney injury = kidney failure | renal failure | acute renal failure | kidneys * fail* | acute kidney injury | AKI | Renal failure | kidney injury | kidneys * shut* | kidneys stopped > Blood creatinine increased, Oliguria, Renal impairment, Hyperkalaemia, Blood urea increased, Oedema peripheral
Renal impairment = renal impairment | impaired kidney function | kidney function * worse* | kidney function * declin* | kidney function * dropped | worsening kidney function | impaired renal function | renal function * deteriorat* | renal function * worse* > Blood creatinine increased
Blood creatinine increased = raised creatinine | creatinine * raised | creatinine * rose | creatinine * risen | elevated creatinine | creatinine * increased | rise in creatinine | creatinine * elevated
Haematuria = hematuria | blood in * urine | bloody urine | red urine | passing blood in
Urinary retention = could not pass urine | unable to pass urine | unable to urinate | could not urinate | urinary retention | cannot pass urine
Dysuria = burning * urinat* | painful urination | pain on passing urine | burning when passing urine
Urinary tract infection = UTI | urine infection | bladder infection | Cystitis | cystitis | water infection > Dysuria, Pollakiuria, Pyrexia
Pollakiuria = frequent urination | passing urine often | urinary frequency
Hypoglycaemia = low blood sugar | hypoglycemi* | hypoglycaemi* | blood sugar * low | blood glucose * low | hypo | hypos | Blood glucose decreased | sugar dropped | sugar crashed | sugar * low | low sugar | sugar fell > Hyperhidrosis, Tremor, Confusional state, Dizziness, Loss of consciousness, Syncope, Palpitations, Hunger, Somnolence, Feeling jittery, Seizure, Coma, Asthenia, Pallor, Agitation
Hyperglycaemia = high blood sugar | hyperglycemi* | blood sugar * high | raised blood sugar | Blood glucose increased | raised glucose
Diabetic ketoacidosis = ketoacidosis | DKA > Vomiting, Nausea, Abdominal pain, Hyperglycaemia, Dyspnoea, Malaise, Fatigue
Lactic acidosis = lactic acid* | Metabolic acidosis | metabolic acidosis > Vomiting, Nausea, Malaise, Dyspnoea, Abdominal pain, Diarrhoea
Hyponatraemia = low sodium | hyponatremi* | sodium * low | Blood sodium decreased | sodium dropped | sodium fell | SIADH | Inappropriate antidiuretic hormone secretion > Confusional state, Nausea, Headache, Seizure, Fatigue
Hyperkalaemia = high potassium | hyperkalemi* | potassium * high | raised potassium | elevated potassium | Blood potassium increased | high potassium | raised potassium | potassium * high | hyperkalemia
Hypokalaemia = low potassium | hypokalemi* | potassium * low | Blood potassium decreased > Muscular weakness, Muscle spasms
Hypothyroidism = underactive thyroid | hypothyroid* > Fatigue, Weight increased
Hyperthyroidism = Graves' disease | Graves disease | overactive thyroid | thyrotoxic* | hyperthyroid* > Palpitations, Weight decreased, Tremor, Tachycardia
Weight increased = weight gain | put on weight | gained weight | gained * kg | putting on weight | put on * kg
Weight decreased = weight loss | lost weight | losing weight | lost * kg
Gynaecomastia = gynecomastia | breast enlargement | breast swelling | enlarged breasts
Menorrhagia = heavy period* | heavy menstrual | heavy bleeding during * period | Heavy menstrual bleeding
Vaginal haemorrhage = vaginal bleeding | vaginal hemorrhage
Erectile dysfunction = impoten* | unable to get an erection | erection problems
Abortion spontaneous = miscarr* | lost the baby | spontaneous abortion | pregnancy loss
Pyrexia = fever* | high temperature | temperature of 3* | temperature of 4* | febrile | raised temperature | running a temperature | spiking temperature* | Body temperature increased
Chills = shiver* | rigor* | chills
Influenza like illness = flu-like | flu like | influenza-like
Sepsis = septic* | blood poisoning | sepsis | Septic shock | bacteraemia > Pyrexia, Hypotension, Tachycardia, Chills, Confusional state, Shock, Malaise
Infection = infected | infection
Cellulitis = cellulitis > Erythema, Swelling, Pain, Pyrexia
Clostridium difficile infection = Clostridium difficile | Clostridioides difficile | C. diff* | C diff | C. difficile | Clostridium difficile colitis > Diarrhoea, Colitis, Pyrexia, Abdominal pain
Candida infection = thrush | candid* | Oral candidiasis | fungal infection | Genital infection fungal | Vulvovaginal candidiasis | Vulvovaginal mycotic infection
Herpes zoster = shingles | herpes zoster > Rash, Blister, Pain
Lymphadenopathy = swollen glands | enlarged lymph nodes | swollen lymph nodes
Neutropenia = neutropeni* | low white cell* | low white blood | Febrile neutropenia | febrile neutropenia | Agranulocytosis | agranulocytosis | Leukopenia | leukopenia | Neutrophil count decreased | White blood cell count decreased | low neutrophil* | low white count | neutrophil* * low | neutrophil* * decreased | low neutrophil* | low white cell* | neutrophil* * fell > Pyrexia, Infection, Oropharyngeal pain, Chills, Malaise
Thrombocytopenia = low platelet* | platelet* * low | thrombocytopeni* | Platelet count decreased | platelets dropped | platelets fell | platelet count * fallen > Contusion, Petechiae, Epistaxis, Gingival bleeding
Pancytopenia = pancytopeni* > Neutropenia, Thrombocytopenia, Anaemia, Pyrexia, Fatigue, Infection
Anaemia = anemi* | anaemi* | low haemoglobin | low hemoglobin | Haemoglobin decreased | haemoglobin * dropped | haemoglobin * fallen | low blood count > Fatigue, Pallor, Dyspnoea
Contusion = bruis* | Increased tendency to bruise
Petechiae = petechia* | Purpura | purpur*
Gingival bleeding = bleeding gums | gums * bleed* | gums bled
Haemorrhage = bled | haemorrhage | hemorrhage | bleeding heavily | heavy bleeding
International normalised ratio increased = INR of * | raised INR | INR * raised | high INR | supratherapeutic INR | INR * high > Contusion
Injection site reaction = injection site | site of the injection | where * injected | Injection site pain | Injection site erythema | Injection site swelling | Injection site bruising | injection-site > Erythema, Pain, Swelling, Pruritus, Induration, Contusion, Rash
Infusion related reaction = infusion reaction | infusion-related reaction | reaction to the infusion > Chills, Pyrexia, Flushing, Dyspnoea, Hypotension, Rash, Nausea, Back pain, Chest discomfort, Urticaria, Pruritus, Hypertension, Headache, Tachycardia
Extravasation = extravasat* | leaked into * tissue
Overdose = overdos* | took too many | double the dose | took twice | Accidental overdose | accidental overdose | Intentional overdose
Drug ineffective = did not work | didn't work | not working | no effect | lack of efficacy | not effective | ineffective | stopped working | Drug effect less than expected
Medication error = wrong dose | wrong drug | dispensing error | medication error | Wrong product administered | Incorrect dose administered
Drug withdrawal syndrome = withdrawal symptoms | withdrawal syndrome | discontinuation syndrome | withdrawal effects | discontinuation symptoms
Gait disturbance = unsteady | difficulty walking | trouble walking | unsteadiness | unable to walk | Balance disorder | off balance | unsteady on * feet
Dysarthria = slurred speech | speech * slurred | slurring | Speech disorder
Facial paralysis = facial droop | face drooped | Bell's palsy | facial palsy | face * droop*
Priapism = priapism | prolonged erection
Nephrolithiasis = kidney stone* | renal stone* | renal colic
Cholelithiasis = gallstone* | Cholecystitis | cholecystitis | gall stone*
Cleft palate = cleft lip | cleft palate | Cleft lip
Spina bifida = spina bifida | neural tube defect | Neural tube defect
Encephalopathy = encephalopath* | leukoencephalopath* | leucoencephalopath* | encephalitis | PRES > Confusional state, Coma, Somnolence, Seizure, Agitation, Headache, Hallucination, Memory impairment, Gait disturbance, Dysarthria
Meningitis aseptic = aseptic meningitis | drug-induced meningitis > Headache, Pyrexia, Vomiting, Nausea
Cardiomyopathy = cardiomyopath* | cardiotoxicity | Cardiotoxicity | left ventricular dysfunction > Cardiac failure, Dyspnoea, Chest pain, Oedema peripheral, Fatigue
Kounis syndrome = Kounis syndrome > Chest pain, Anaphylactic reaction, Hypotension, Syncope, Flushing, Myocardial infarction, Shock, Urticaria
Atrioventricular block = AV block | heart block | atrioventricular block > Bradycardia, Syncope, Dizziness
Methaemoglobinaemia = methemoglobin* | methaemoglobin* > Hypoxia, Cyanosis, Dyspnoea, Oxygen saturation decreased, Headache
Haemophagocytic lymphohistiocytosis = hemophagocytic lymphohistiocytosis | HLH | macrophage activation syndrome > Pyrexia, Pancytopenia, Anaemia, Thrombocytopenia, Neutropenia, Hepatic enzyme increased
Thrombotic microangiopathy = thrombotic microangiopath* | TMA | haemolytic uraemic syndrome | hemolytic uremic syndrome | thrombotic thrombocytopenic purpura | TTP > Anaemia, Thrombocytopenia, Acute kidney injury, Renal impairment, Petechiae, Blood creatinine increased, Haematuria
Haemolytic anaemia = hemolytic anemia | haemolytic anaemia | haemolysis | hemolysis > Anaemia, Jaundice, Fatigue, Chromaturia
Thrombocytosis = thrombocytosis
Eosinophilia = eosinophilia
Vasculitis = vasculiti* | Hypersensitivity vasculitis > Rash, Petechiae, Haematuria
Psychotic disorder = psychosis | psychotic | mania | manic > Hallucination, Agitation, Insomnia, Confusional state
Catatonia = catatoni*
Parkinsonism = parkinsonism > Tremor, Gait disturbance
Dyskinesia = dyskinesi* | choreoathetosis | chorea
Myasthenia gravis = myasthenia* | myasthenic crisis > Muscular weakness, Dysphagia, Diplopia, Dyspnoea, Respiratory failure
Myositis = myositis | myopath* | polymyositis > Myalgia, Muscular weakness, Blood creatine phosphokinase increased
Hypophysitis = hypophysitis | hypopituitarism > Fatigue, Headache, Adrenal insufficiency, Hyponatraemia
Adrenal insufficiency = adrenal insufficiency | adrenal crisis | adrenal suppression | hypoadrenalism > Fatigue, Hypotension, Hyponatraemia, Nausea, Vomiting
Hyperprolactinaemia = hyperprolactin* | hyper-prolactin* | galactorrhea | galactorrhoea
Hypocalcaemia = hypocalcemi* | hypocalcaemi* > Muscle spasms, Paraesthesia, Seizure
Hypercalcaemia = hypercalcemi* | hypercalcaemi* > Confusional state, Fatigue
Hypomagnesaemia = hypomagnesemi* | hypomagnesaemi*
Hypermagnesaemia = hypermagnesemi* | hypermagnesaemi*
Hypophosphataemia = hypophosphatemi* | hypophosphataemi*
Hyperammonaemia = hyperammonemi* | hyperammonaemi* > Confusional state, Encephalopathy
Hypertriglyceridaemia = hypertriglyceridemi* | hypertriglyceridaemi* > Pancreatitis
Osteomalacia = osteomalaci* > Pain, Back pain, Fracture
Nephrotic syndrome = nephrotic syndrome > Oedema peripheral, Proteinuria
Tubulointerstitial nephritis = interstitial nephritis > Acute kidney injury, Renal impairment, Blood creatinine increased, Haematuria
Fanconi syndrome = Fanconi* syndrome > Hypokalaemia
Diabetes insipidus = diabetes insipidus > Pollakiuria
Lupus-like syndrome = lupus-like | drug-induced lupus | lupus erythematosus > Arthralgia, Rash, Pyrexia, Fatigue, Photosensitivity reaction, Petechiae
Psoriasis = psoria*
Pemphigoid = pemphigoid | pemphigus > Blister, Pruritus
Acute generalised exanthematous pustulosis = exanthematous pustulosis | AGEP > Rash, Pyrexia, Erythema
Gingival hypertrophy = gingival enlargement | gingival overgrowth | gingival hyperplasia
Raynaud's phenomenon = Raynaud*
Serum sickness = serum sickness* > Rash, Arthralgia, Pyrexia
Oesophagitis = esophagitis | oesophagitis > Dysphagia, Chest pain, Dyspepsia
Gastritis = gastritis > Abdominal pain, Nausea, Vomiting
Ileus = ileus | pseudo-obstruction | gastroparesis > Vomiting, Constipation, Abdominal pain
Intestinal ischaemia = ischemic small intestine | intestinal ischemi* | bowel ischemi* | mesenteric ischemi* | ischemic bowel | intestinal ischaemi* > Abdominal pain
Intestinal perforation = bowel perforation | intestinal perforation | perforated bowel > Abdominal pain
Pleural effusion = pleural effusion* > Dyspnoea
Thrombosis = thrombosis | thrombus | thrombotic event* | Arterial thrombosis | Aortic thrombosis
Coagulopathy = coagulopath* | haemophilia | hemophilia > Haemorrhage, Contusion
Capillary leak syndrome = capillary leak syndrome | SCLS > Oedema peripheral, Hypotension
Cytokine release syndrome = cytokine release syndrome | CRS > Pyrexia, Hypotension
Optic neuropathy = optic neuropath* | optic neuritis > Visual impairment, Vision blurred, Blindness
Uveitis = uveitis | scleritis | iritis > Eye pain, Visual impairment
Retinopathy = retinopath* | maculopath* > Visual impairment, Vision blurred
Leukopenia = leukopeni* | leucopeni* | low white cell*
Agranulocytosis = agranulocytosis > Neutropenia, Pyrexia, Sepsis
Multiple organ dysfunction syndrome = multiorgan failure | multi-organ failure | multiple organ failure | multiple organ dysfunction*
Oesophageal ulcer = esophageal ulcer* | oesophageal ulcer* | ulcer * oesophagus | ulcer * esophagus > Dysphagia, Chest pain, Dyspepsia, Oesophagitis
Gambling disorder = gambling | betting | Pathological gambling | compulsive gambling
Congenital anomaly = birth defect | congenital malformation | congenital anomaly | malformation
`;

export interface Concept {
  /** The coded wording the line starts with. */
  id: string;
  ways: RegExp;
  explains: ReadonlySet<string>;
}

const literal = (s: string): string =>
  s
    .trim()
    .split(/\s+/)
    // A star alone is one to three words of anything; at the end of a word it is any ending.
    .map((w) =>
      w === '*'
        ? "(?:[\\w’'-]+\\s+){0,3}?[\\w’'-]*"
        : w.replace(/[.\\/()+?[\]{}^$|]/g, '\\$&').replace(/\*/g, '[\\w-]*'),
    )
    .join('\\s+')
    // "a * b" may also be "a b".
    .replace(/\\s\+(\(\?:\[\\w’'-\]\+\\s\+\)\{0,3\}\?\[\\w’'-\]\*)\\s\+/g, "\\s+(?:[\\w’'-]+\\s+){0,4}?");

/** Short capital names (MI, SJS) must be capitals in the text too; everything else is read in any case. */
const isAcronym = (s: string): boolean => /^[A-Z][A-Z/.]{1,7}$/.test(s.trim());
const anyCase = (src: string): string =>
  src.replace(/(?<![\\[])[a-z](?![\w-]*\])/g, (c) => `[${c}${c.toUpperCase()}]`);

export const CONCEPTS: readonly Concept[] = EVENTS.trim()
  .split('\n')
  .map((line) => {
    const [head, signs = ''] = line.split(' > ');
    const [id, rest = ''] = head!.split(' = ');
    const words = [id!, ...rest.split(' | ')].filter(Boolean);
    const loose = words.filter((w) => !isAcronym(w)).map((w) => anyCase(literal(w.toLowerCase())));
    const strict = words.filter(isAcronym).map(literal);
    return {
      id: id!.trim(),
      ways: new RegExp(
        `(?<![\\w-])(?:${[...loose, ...strict].sort((a, b) => b.length - a.length).join('|')})(?![\\w])`,
        'g',
      ),
      explains: new Set(
        signs
          .split(', ')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    };
  });

const byId = new Map(CONCEPTS.map((c) => [c.id, c]));
export const conceptNamed = (id: string): Concept | undefined => byId.get(id);

/** Every event named in a text, longest match first where two overlap. */
export function eventsIn(text: string): Array<{ id: string; start: number; end: number }> {
  const all: Array<{ id: string; start: number; end: number }> = [];
  for (const c of CONCEPTS)
    for (const m of text.matchAll(c.ways)) all.push({ id: c.id, start: m.index, end: m.index + m[0].length });
  all.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: typeof all = [];
  for (const e of all) if (!kept.some((k) => e.start < k.end && k.start < e.end)) kept.push(e);
  return kept.sort((a, b) => a.start - b.start);
}

/** The event a coded term stands for, if it is one on the list. */
export function conceptOf(term: string): string | undefined {
  const t = term.trim().toLowerCase();
  const exact = CONCEPTS.find((c) => c.id.toLowerCase() === t);
  if (exact) return exact.id;
  const found = eventsIn(term);
  return found.sort((a, b) => b.end - b.start - (a.end - a.start))[0]?.id;
}
