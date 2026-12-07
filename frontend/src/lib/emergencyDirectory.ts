export interface EmergencyNumber {
  label: string;
  number: string;
  agency: string;
}

export interface RegionalHelplineSet {
  regionLabel: string;
  numbers: EmergencyNumber[];
}

/**
 * Real public emergency & civil defense telephone directories by theater/country.
 * Used purely for informational quick-dial links (`tel:`).
 */
export function getRegionalHelplines(
  region?: string,
  countries?: string[],
  isIndiaFocus?: boolean
): RegionalHelplineSet {
  const upperRegion = (region ?? '').toUpperCase();
  const upperCountries = (countries ?? []).map((c) => c.toUpperCase());

  if (
    isIndiaFocus ||
    upperRegion === 'INDIA' ||
    upperRegion === 'SOUTH_ASIA' ||
    upperCountries.includes('IN') ||
    upperCountries.includes('IND')
  ) {
    return {
      regionLabel: 'India / South Asia Civil Defense',
      numbers: [
        { label: 'All-in-One Emergency', number: '112', agency: 'National ERSS' },
        { label: 'Disaster Management', number: '1078', agency: 'NDMA Helpline' },
        { label: 'Medical / Ambulance', number: '108', agency: 'Emergency EMS' },
        { label: 'Fire & Rescue', number: '101', agency: 'Fire Services' },
      ],
    };
  }

  if (
    upperRegion === 'AMERICAS' ||
    upperRegion.includes('AMERICA') ||
    upperCountries.includes('US') ||
    upperCountries.includes('CA')
  ) {
    return {
      regionLabel: 'Americas Emergency Services',
      numbers: [
        { label: 'Police / Fire / EMS', number: '911', agency: '911 Dispatch' },
        { label: 'Crisis & Disaster Distress', number: '988', agency: 'SAMHSA Lifeline' },
      ],
    };
  }

  if (upperRegion === 'EUROPE' || upperRegion.includes('EUROPE')) {
    return {
      regionLabel: 'European Union Emergency Services',
      numbers: [
        { label: 'EU Universal Emergency', number: '112', agency: '112 Dispatch' },
        { label: 'Medical EMS (Cross-EU)', number: '112', agency: 'Civil Protection' },
      ],
    };
  }

  if (upperCountries.includes('JP') || upperCountries.includes('JPN')) {
    return {
      regionLabel: 'Japan Emergency Services',
      numbers: [
        { label: 'Fire & Ambulance', number: '119', agency: 'FDMA' },
        { label: 'Police', number: '110', agency: 'NPA' },
      ],
    };
  }

  if (upperCountries.includes('AU') || upperCountries.includes('AUS')) {
    return {
      regionLabel: 'Australia / Oceania Emergency',
      numbers: [
        { label: 'Police / Fire / EMS', number: '000', agency: 'Triple Zero' },
        { label: 'SES Flood & Storm', number: '132500', agency: 'State Emergency Service' },
      ],
    };
  }

  return {
    regionLabel: 'International Emergency Standards',
    numbers: [
      { label: 'GSM / International Emergency', number: '112', agency: 'Universal GSM' },
      { label: 'North America / Standard', number: '911', agency: 'Emergency Dispatch' },
    ],
  };
}
