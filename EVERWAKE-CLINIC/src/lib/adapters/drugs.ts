/**
 * Drug names common in Egyptian clinics, as the box spells them. Only a hint to the speech service, so it writes
 * "Concor" when it hears one; never shown, never suggested to anyone. A doctor's own list grows from their reports.
 */
export const DRUGS = `
Concor Coversyl Coversam Exforge Norvasc Amlor Capoten Zestril Tritace Micardis Atacand Diovan Cozaar Lasix Aldactone Natrilix Lipitor Ator Crestor
Plavix Aspocid Jusprin Marevan Xarelto Eliquis Nitroderm Isordil Procoralan Lanoxin Cordarone Entresto Forxiga Jardiance Betaloc Inderal
Glucophage Cidophage Amaryl Diamicron Januvia Janumet Galvus Lantus Mixtard NovoRapid Ozempic Trulicity Eltroxin Euthyrox Carbimazole
Nexium Controloc Pantoloc Pariet Zantac Motilium Primperan Gaviscon Maalox Duspatalin Buscopan Colona Flagyl Antinal Smecta Duphalac
Augmentin Hibiotic Curam Zithromax Zisrocin Klacid Cefixime Suprax Rocephin Ciprofloxacin Ciprobay Tavanic Vibramycin Ultracillin
Panadol Paracetamol Cetal Brufen Cataflam Voltaren Celebrex Arcoxia Mobic Ketofan Feldene Myolgin Tramadol Lyrica Neurontin Milga Neurobion
Ventolin Farcolin Symbicort Seretide Pulmicort Singulair Clarityne Zyrtec Telfast Claritine Avamys Nasonex Otrivin Bronchicum Mucosol
Elica Betaderm Fucidin Fucicort Bactroban Nizoral Lamisil Diflucan Roaccutane Differin Acretin Panthenol Kenacomb
Ferrotron Feroglobin Osteocare Vidrop Cal-Mag Devarol Fosamax Prednisolone Solupred Hostacortin Dexamethasone Colchicine Zyloric
ECG Echo Holter MRI CT X-ray Ultrasound Doppler HbA1c CBC TSH LDL HDL ALT AST Creatinine INR ESR CRP SPO2
`.trim().split(/\s+/);
