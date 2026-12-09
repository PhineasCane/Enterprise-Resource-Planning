import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import api from '../../services/api';
import { logout } from './authSlice';
import { getBusinessBranding } from '../../utils/businessProfile';

// Async thunks
export const fetchBusinessProfile = createAsyncThunk(
  'businessProfile/fetchBusinessProfile',
  async (_, { rejectWithValue }) => {
    try {
      const response = await api.get('/business-profile');
      return response.data;
    } catch (error) {
      return rejectWithValue(error.response?.data?.message || 'Failed to fetch business profile');
    }
  }
);

export const fetchBusinessBranding = createAsyncThunk(
  'businessProfile/fetchBusinessBranding',
  async (_, { rejectWithValue }) => {
    try {
      const response = await api.get('/business-profile/branding');
      return response.data.data;
    } catch (error) {
      return rejectWithValue(error.response?.data?.message || 'Failed to fetch business branding');
    }
  }
);

export const createBusinessProfile = createAsyncThunk(
  'businessProfile/createBusinessProfile',
  async (profileData, { rejectWithValue }) => {
    try {
      // Create FormData for file upload
      const formData = new FormData();
      
      // Add basic fields
      formData.append('name', profileData.name);
      
      // Add individual company fields
      if (profileData.settings) {
        Object.keys(profileData.settings).forEach(key => {
          const value = profileData.settings[key];
          if (value !== undefined && value !== null && value !== '' && key !== 'company_logo' && key !== 'logo_type' && key !== 'logo_name') {
            formData.append(key, value);
          }
        });
      }
      
      // Add logo data only if a new File was selected
      if (profileData.company_logo instanceof File) {
        formData.append('company_logo', profileData.company_logo);
        if (profileData.company_logo_type) {
          formData.append('company_logo_type', profileData.company_logo_type);
        }
        if (profileData.company_logo_name) {
          formData.append('company_logo_name', profileData.company_logo_name);
        }
      }
      
      const response = await api.post('/business-profile', formData);
      return response.data;
    } catch (error) {
      return rejectWithValue(error.response?.data?.message || 'Failed to create business profile');
    }
  }
);

export const updateBusinessProfile = createAsyncThunk(
  'businessProfile/updateBusinessProfile',
  async (profileData, { rejectWithValue }) => {
    try {
      console.log('updateBusinessProfile thunk called with:', profileData);
      
      // Create FormData for file upload
      const formData = new FormData();
      
      // Add basic fields
      formData.append('name', profileData.name);
      
      // Add individual company fields
      if (profileData.settings) {
        Object.keys(profileData.settings).forEach(key => {
          const value = profileData.settings[key];
          if (value !== undefined && value !== null && value !== '' && key !== 'company_logo' && key !== 'logo_type' && key !== 'logo_name') {
            formData.append(key, value);
          }
        });
      }
      
      // Add logo data only if a new File was selected
      if (profileData.company_logo instanceof File) {
        formData.append('company_logo', profileData.company_logo);
        if (profileData.company_logo_type) {
          formData.append('company_logo_type', profileData.company_logo_type);
        }
        if (profileData.company_logo_name) {
          formData.append('company_logo_name', profileData.company_logo_name);
        }
      }
      if (profileData.remove_company_logo) {
        formData.append('remove_company_logo', 'true');
      }
      
      const response = await api.put('/business-profile', formData);
      
      console.log('Update response:', response.data);
      return response.data;
    } catch (error) {
      console.error('Update error:', error);
      return rejectWithValue(error.response?.data?.message || 'Failed to update business profile');
    }
  }
);

export const deleteBusinessProfile = createAsyncThunk(
  'businessProfile/deleteBusinessProfile',
  async (_, { rejectWithValue }) => {
    try {
      const response = await api.delete('/business-profile');
      return response.data;
    } catch (error) {
      return rejectWithValue(error.response?.data?.message || 'Failed to delete business profile');
    }
  }
);

const initialState = {
  profile: null,
  branding: null,
  brandingStatus: 'idle',
  exists: false,
  status: 'idle', // 'idle' | 'loading' | 'succeeded' | 'failed'
  error: null,
  message: null
};

const businessProfileSlice = createSlice({
  name: 'businessProfile',
  initialState,
  reducers: {
    clearError: (state) => {
      state.error = null;
      state.message = null;
    },
    clearBusinessProfile: (state) => {
      state.profile = null;
      state.branding = null;
      state.brandingStatus = 'idle';
      state.exists = false;
      state.status = 'idle';
      state.error = null;
      state.message = null;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(logout, () => initialState)
      .addCase(fetchBusinessBranding.pending, (state) => {
        state.brandingStatus = 'loading';
        state.branding = null;
      })
      .addCase(fetchBusinessBranding.fulfilled, (state, action) => {
        state.brandingStatus = 'succeeded';
        state.branding = action.payload;
      })
      .addCase(fetchBusinessBranding.rejected, (state, action) => {
        state.brandingStatus = 'failed';
        state.error = action.payload;
      })
      // Fetch business profile
      .addCase(fetchBusinessProfile.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchBusinessProfile.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.profile = action.payload.data;
        state.exists = action.payload.exists;
        state.error = null;
      })
      .addCase(fetchBusinessProfile.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload;
      })
      
      // Create business profile
      .addCase(createBusinessProfile.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(createBusinessProfile.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.profile = action.payload.data;
        state.branding = getBusinessBranding(action.payload.data);
        state.brandingStatus = 'succeeded';
        state.exists = true;
        state.message = action.payload.message;
        state.error = null;
      })
      .addCase(createBusinessProfile.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload;
      })
      
      // Update business profile
      .addCase(updateBusinessProfile.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(updateBusinessProfile.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.profile = action.payload.data;
        state.branding = getBusinessBranding(action.payload.data);
        state.brandingStatus = 'succeeded';
        state.exists = true;
        state.message = action.payload.message;
        state.error = null;
      })
      .addCase(updateBusinessProfile.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload;
      })
      
      // Delete business profile
      .addCase(deleteBusinessProfile.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(deleteBusinessProfile.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.profile = null;
        state.branding = null;
        state.brandingStatus = 'succeeded';
        state.exists = false;
        state.message = action.payload.message;
        state.error = null;
      })
      .addCase(deleteBusinessProfile.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload;
      });
  }
});

export const { clearError, clearBusinessProfile } = businessProfileSlice.actions;

// Selectors
export const selectBusinessProfile = (state) => state.businessProfile.profile;
export const selectBusinessBranding = (state) => state.businessProfile.branding;
export const selectBusinessBrandingStatus = (state) => state.businessProfile.brandingStatus;
export const selectBusinessProfileExists = (state) => state.businessProfile.exists;
export const selectBusinessProfileStatus = (state) => state.businessProfile.status;
export const selectBusinessProfileError = (state) => state.businessProfile.error;
export const selectBusinessProfileMessage = (state) => state.businessProfile.message;

export default businessProfileSlice.reducer;
