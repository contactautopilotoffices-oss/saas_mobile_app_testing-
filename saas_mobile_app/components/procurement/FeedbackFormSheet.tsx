// @ts-nocheck
/**
 * Monthly Requisition & Vendor Feedback form — port of web MonthlyFeedbackFormModal.
 * Same questions, options, defaults (Yes / High / Good) and POST body as web.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text } from 'react-native';
import { friendlyError } from '@/lib/errors';
import { Sheet, Chip, Field, Btn, Banner, usePalette, ui, ACCENT, SUCCESS, WARN, DANGER, toneText } from './CatalogUi';
import { submitFeedback } from '@/services/procurementCatalogService';
import DropdownPicker from '@/components/ui/DropdownPicker';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const toneFor = (opt: string) =>
  ['Yes', 'High', 'Good'].includes(opt) ? SUCCESS : ['Medium', 'Average'].includes(opt) ? WARN : DANGER;

function Question({ text, options, value, onChange, remark, onRemark, remarkPlaceholder }: any) {
  const p = usePalette();
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={{ color: p.text, fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginBottom: 8 }}>{text}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {options.map((opt) => (
          <Chip key={opt} label={opt} color={toneFor(opt)} active={value === opt} onPress={() => onChange(opt)} />
        ))}
      </View>
      <Field placeholder={remarkPlaceholder} value={remark} onChangeText={onRemark} style={{ marginBottom: 0 }} />
    </View>
  );
}

export default function FeedbackFormSheet({ visible, onClose, onSuccess, properties = [], selectedPropertyId }: any) {
  const p = usePalette();
  const now = new Date();
  const [propertyId, setPropertyId] = useState(selectedPropertyId || properties[0]?.id || '');
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());

  const [hkReceived, setHkReceived] = useState('Yes');
  const [hkReceivedRemark, setHkReceivedRemark] = useState('');
  const [hkQuality, setHkQuality] = useState('High');
  const [hkQualityRemark, setHkQualityRemark] = useState('');
  const [mpQuality, setMpQuality] = useState('Good');
  const [mpQualityRemark, setMpQualityRemark] = useState('');
  const [mpReliever, setMpReliever] = useState('Yes');
  const [mpRelieverRemark, setMpRelieverRemark] = useState('');
  const [amcReport, setAmcReport] = useState('Yes');
  const [amcReportRemark, setAmcReportRemark] = useState('');
  const [amcSchedule, setAmcSchedule] = useState('Yes');
  const [amcScheduleRemark, setAmcScheduleRemark] = useState('');
  const [remarks, setRemarks] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!visible) return;
    setError('');
    setSuccess('');
    if (selectedPropertyId) setPropertyId(selectedPropertyId);
    else if (!propertyId && properties.length > 0) setPropertyId(properties[0].id);
  }, [visible, selectedPropertyId, properties]);

  const submittingRef = useRef(false);
  const submit = async () => {
    if (submittingRef.current) return;
    setError('');
    setSuccess('');
    if (!propertyId) {
      setError('Please select a property.');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    const res = await submitFeedback({
      property_id: propertyId,
      month,
      year,
      hk_received_as_approved: hkReceived,
      hk_received_remark: hkReceivedRemark,
      hk_material_quality: hkQuality,
      hk_quality_remark: hkQualityRemark,
      manpower_quality_satisfaction: mpQuality,
      manpower_quality_remark: mpQualityRemark,
      manpower_reliever_on_time: mpReliever,
      manpower_reliever_remark: mpRelieverRemark,
      amc_service_report_on_time: amcReport,
      amc_report_remark: amcReportRemark,
      amc_services_on_schedule: amcSchedule,
      amc_schedule_remark: amcScheduleRemark,
      remarks,
    });
    if (res.error) {
      setError(friendlyError(res.error, 'Failed to submit monthly feedback.'));
      submittingRef.current = false;
      setSubmitting(false);
      return;
    }
    setSuccess('Monthly feedback submitted successfully!');
    setTimeout(() => {
      submittingRef.current = false;
      setSubmitting(false);
      onSuccess?.();
      onClose();
    }, 1200);
  };

  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Monthly Requisition & Vendor Feedback"
      subtitle="Consolidated evaluation for Property Requisitions, Manpower & AMC Vendors"
      footer={
        <>
          <Btn label="Cancel" outline color={p.subtext} disabled={submitting} onPress={onClose} style={{ flex: 1 }} />
          <Btn label={submitting ? 'Submitting...' : 'Submit Monthly Feedback'} loading={submitting} onPress={submit} style={{ flex: 1.6 }} />
        </>
      }
    >
      <Banner text={error} onClose={() => setError('')} />
      <Banner text={success} kind="success" />

      {properties.length > 1 ? (
        <DropdownPicker
          label="Property"
          value={propertyId}
          options={properties.map((pr) => ({ id: pr.id, name: pr.name, icon: 'business-outline' as const }))}
          onSelect={setPropertyId}
          placeholder="Select Property..."
          modalTitle="Select Feedback Property"
          accentColor={ACCENT}
          containerStyle={{ marginBottom: 12 }}
        />
      ) : (
        <View style={{ marginBottom: 12 }}>
          <Text style={[ui.label, { color: p.subtext }]}>Property</Text>
          <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>
            {properties.find((x) => x.id === propertyId)?.name || 'Assigned Property'}
          </Text>
        </View>
      )}

      <Text style={[ui.label, { color: p.subtext }]}>Evaluation month</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 }}>
        {MONTH_NAMES.map((name, idx) => (
          <Chip key={name} small label={name.slice(0, 3)} active={month === idx + 1} onPress={() => setMonth(idx + 1)} />
        ))}
      </View>
      <Text style={[ui.label, { color: p.subtext }]}>Year</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 }}>
        {years.map((y) => (
          <Chip key={y} small label={String(y)} active={year === y} onPress={() => setYear(y)} />
        ))}
      </View>

      <Text style={[ui.sectionTitle, { color: toneText(ACCENT, p.isDark), marginBottom: 10 }]}>Housekeeping, Beverages & Tissue</Text>
      <Question
        text="1. Was the material received as per your approved requisition?"
        options={['Yes', 'No']}
        value={hkReceived}
        onChange={setHkReceived}
        remark={hkReceivedRemark}
        onRemark={setHkReceivedRemark}
        remarkPlaceholder="Remark for Q1 (Optional)..."
      />
      <Question
        text="2. How would you rate the quality of the material received?"
        options={['High', 'Medium', 'Low']}
        value={hkQuality}
        onChange={setHkQuality}
        remark={hkQualityRemark}
        onRemark={setHkQualityRemark}
        remarkPlaceholder="Remark for Q2 (Optional)..."
      />

      <Text style={[ui.sectionTitle, { color: toneText(ACCENT, p.isDark), marginBottom: 10 }]}>Manpower</Text>
      <Question
        text="1. How satisfied are you with the quality of manpower services provided?"
        options={['Good', 'Average', 'Poor']}
        value={mpQuality}
        onChange={setMpQuality}
        remark={mpQualityRemark}
        onRemark={setMpQualityRemark}
        remarkPlaceholder="Remark for Manpower Quality (Optional)..."
      />
      <Question
        text="2. Does the reliever report on time when required?"
        options={['Yes', 'No']}
        value={mpReliever}
        onChange={setMpReliever}
        remark={mpRelieverRemark}
        onRemark={setMpRelieverRemark}
        remarkPlaceholder="Remark for Reliever Punctuality (Optional)..."
      />

      <Text style={[ui.sectionTitle, { color: toneText(ACCENT, p.isDark), marginBottom: 10 }]}>AMC (Annual Maintenance Contract)</Text>
      <Question
        text="1. Does the vendor provide the service report on time?"
        options={['Yes', 'No']}
        value={amcReport}
        onChange={setAmcReport}
        remark={amcReportRemark}
        onRemark={setAmcReportRemark}
        remarkPlaceholder="Remark for Service Report (Optional)..."
      />
      <Question
        text="2. Does the vendor provide the required services within the scheduled time?"
        options={['Yes', 'No']}
        value={amcSchedule}
        onChange={setAmcSchedule}
        remark={amcScheduleRemark}
        onRemark={setAmcScheduleRemark}
        remarkPlaceholder="Remark for Service Schedule (Optional)..."
      />

      <Field
        label="Additional overall remarks / comments (optional)"
        multiline
        value={remarks}
        onChangeText={setRemarks}
        placeholder="Specify any general details regarding material delays, quality issues, or vendor notes..."
      />
    </Sheet>
  );
}
