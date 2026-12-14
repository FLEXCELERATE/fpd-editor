/**
 * The VDI_FPD domain library for AutomationML (CAEX 3.0), embedded in every
 * exported document so the file opens without the library at hand.
 *
 * Source: VDI_FPD_DomainLibrary_v0.7.aml (class version 1.2.0) from
 * https://github.com/hsu-aut/aml-graphical-description-languages, MIT License,
 * Copyright (c) 2026
 * Helmut-Schmidt-University - Institute of Automation. Taken over unchanged: the
 * four class libraries, without the file header and its ExternalReferences.
 *
 * Do not edit by hand. To update, replace the text between the backticks with
 * the libraries of the new library file.
 */

/** Version of the embedded VDI_FPD class libraries. */
export const VDI_FPD_LIBRARY_VERSION = '1.2.0';

// prettier-ignore
export const VDI_FPD_LIBRARIES_XML = `  <InterfaceClassLib Name="VDI_FPD_InterfaceClassLib">
    <Description>Flow and usage port interfaces for the Formalized Process Description (FPD).</Description>
    <Version>1.2.0</Version>
    <InterfaceClass Name="FPD_Port" RefBaseClassPath="AutomationMLBaseLibrariesAMLEd22_11_0@AutomationMLInterfaceClassLib/AutomationMLBaseInterface/Port">
      <Description>Abstract base port for all FPD connections.</Description>
      <Version>1.2.0</Version>
      <Attribute Name="PortCoordinate" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Point">
        <Attribute Name="x" AttributeDataType="xs:double" />
        <Attribute Name="y" AttributeDataType="xs:double" />
      </Attribute>
    </InterfaceClass>
    <InterfaceClass Name="FPD_FlowIn" RefBaseClassPath="VDI_FPD_InterfaceClassLib/FPD_Port">
      <Version>1.2.0</Version>
    </InterfaceClass>
    <InterfaceClass Name="FPD_FlowOut" RefBaseClassPath="VDI_FPD_InterfaceClassLib/FPD_Port">
      <Version>1.2.0</Version>
    </InterfaceClass>
    <InterfaceClass Name="FPD_Usage" RefBaseClassPath="VDI_FPD_InterfaceClassLib/FPD_Port">
      <Version>1.2.0</Version>
    </InterfaceClass>
    <InterfaceClass Name="FPD_ParallelFlowIn" RefBaseClassPath="VDI_FPD_InterfaceClassLib/FPD_Port">
      <Version>1.2.0</Version>
    </InterfaceClass>
    <InterfaceClass Name="FPD_ParallelFlowOut" RefBaseClassPath="VDI_FPD_InterfaceClassLib/FPD_Port">
      <Version>1.2.0</Version>
    </InterfaceClass>
    <InterfaceClass Name="FPD_AlternativeFlowIn" RefBaseClassPath="VDI_FPD_InterfaceClassLib/FPD_Port">
      <Version>1.2.0</Version>
    </InterfaceClass>
    <InterfaceClass Name="FPD_AlternativeFlowOut" RefBaseClassPath="VDI_FPD_InterfaceClassLib/FPD_Port">
      <Version>1.2.0</Version>
    </InterfaceClass>
  </InterfaceClassLib>
  <RoleClassLib Name="VDI_FPD_RoleClassLib">
    <Description>Semantic model of the FPD per VDI/VDE 3682. Flat layout with explicit inheritance via RefBaseClassPath.</Description>
    <Version>1.2.0</Version>
    <RoleClass Name="FPD_Process" RefBaseClassPath="AutomationMLBaseLibrariesAMLEd22_11_0@AutomationMLBaseRoleClassLib/AutomationMLBaseRole/Structure">
      <Description>Process (Part 2, Fig. 2). Aggregates states (2..*), system limit (1), and process operators (1..*).</Description>
      <Version>1.2.0</Version>
      <Attribute Name="refObj" AttributeDataType="xs:IDREF" RefAttributeType="ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib/refAbstractObj">
        <Description>Reference to the parent process operator whose decomposition this process represents (refAbstractObj: this process is the detail representation of the operator).</Description>
      </Attribute>
    </RoleClass>
    <RoleClass Name="FPD_SystemLimit">
      <Description>System limit (Part 1, p. 9). Peer aggregate of the process, not a container.</Description>
      <Version>1.2.0</Version>
      <Attribute Name="Identification" AttributeDataType="xs:string" RefAttributeType="VDI_FPD_AttributeTypeLib/FPD_Identification">
        <Attribute Name="uniqueIdent" AttributeDataType="xs:string" />
        <Attribute Name="longName" AttributeDataType="xs:string" />
        <Attribute Name="shortName" AttributeDataType="xs:string" />
        <Attribute Name="versionNumber" AttributeDataType="xs:string" />
        <Attribute Name="revisionNumber" AttributeDataType="xs:string" />
      </Attribute>
      <Attribute Name="ViewInformation" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Bounds">
        <Attribute Name="position" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Point">
          <Attribute Name="x" AttributeDataType="xs:double" />
          <Attribute Name="y" AttributeDataType="xs:double" />
        </Attribute>
        <Attribute Name="width" AttributeDataType="xs:double" />
        <Attribute Name="height" AttributeDataType="xs:double" />
      </Attribute>
    </RoleClass>
    <RoleClass Name="FPD_Object" RefBaseClassPath="AutomationMLBaseLibrariesAMLEd22_11_0@AutomationMLBaseRoleClassLib/AutomationMLBaseRole">
      <Description>Abstract base for all FPB objects (Part 1, p. 4: product, energy, information, process operator, technical resource).</Description>
      <Version>1.2.0</Version>
      <Attribute Name="Identification" AttributeDataType="xs:string" RefAttributeType="VDI_FPD_AttributeTypeLib/FPD_Identification">
        <Attribute Name="uniqueIdent" AttributeDataType="xs:string" />
        <Attribute Name="longName" AttributeDataType="xs:string" />
        <Attribute Name="shortName" AttributeDataType="xs:string" />
        <Attribute Name="versionNumber" AttributeDataType="xs:string" />
        <Attribute Name="revisionNumber" AttributeDataType="xs:string" />
      </Attribute>
      <Attribute Name="Characteristics" AttributeDataType="xs:string">
        <Description>Container for characteristics (Part 2, Fig. 3).</Description>
      </Attribute>
      <Attribute Name="ViewInformation" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Bounds">
        <Attribute Name="position" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Point">
          <Attribute Name="x" AttributeDataType="xs:double" />
          <Attribute Name="y" AttributeDataType="xs:double" />
        </Attribute>
        <Attribute Name="width" AttributeDataType="xs:double" />
        <Attribute Name="height" AttributeDataType="xs:double" />
      </Attribute>
    </RoleClass>
    <RoleClass Name="FPD_State" RefBaseClassPath="VDI_FPD_RoleClassLib/FPD_Object">
      <Description>Abstract state (Part 2, Fig. 2). Inherits Identification and Characteristics from FPD_Object.</Description>
      <Version>1.2.0</Version>
      <Attribute Name="refObj" AttributeDataType="xs:IDREF" RefAttributeType="ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib/refBaseObj">
        <Description>Reference to the original state instance that this boundary state represents (refBaseObj: same logical object, complementary view). Always points to the top-level original, regardless of decomposition depth.</Description>
      </Attribute>
    </RoleClass>
    <RoleClass Name="FPD_Product" RefBaseClassPath="VDI_FPD_RoleClassLib/FPD_State">
      <Version>1.2.0</Version>
    </RoleClass>
    <RoleClass Name="FPD_Energy" RefBaseClassPath="VDI_FPD_RoleClassLib/FPD_State">
      <Version>1.2.0</Version>
    </RoleClass>
    <RoleClass Name="FPD_Information" RefBaseClassPath="VDI_FPD_RoleClassLib/FPD_State">
      <Version>1.2.0</Version>
    </RoleClass>
    <RoleClass Name="FPD_ProcessOperator" RefBaseClassPath="VDI_FPD_RoleClassLib/FPD_Object">
      <Description>Process operator (Part 2, Fig. 2). Inherits Identification and Characteristics from FPD_Object.</Description>
      <Version>1.2.0</Version>
      <Attribute Name="refProcess" AttributeDataType="xs:IDREF" RefAttributeType="ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib/refDetailObj">
        <Description>Reference to the child process that decomposes this operator (refDetailObj: the child process is the more detailed representation). Empty if the operator is not further decomposed.</Description>
      </Attribute>
    </RoleClass>
    <RoleClass Name="FPD_TechnicalResource" RefBaseClassPath="VDI_FPD_RoleClassLib/FPD_Object">
      <Description>Technical resource (Part 1, p. 9). Located outside the system limit, associated via usage.</Description>
      <Version>1.2.0</Version>
    </RoleClass>
  </RoleClassLib>
  <SystemUnitClassLib Name="VDI_FPD_SystemUnitClassLib">
    <Description>Instantiation templates with mirrored attributes and SUC inheritance.</Description>
    <Version>1.2.0</Version>
    <SystemUnitClass Name="FPD_Process" ID="05bc5d6b-dddd-42c4-9047-ba0c3ac38487">
      <Version>1.2.0</Version>
      <Attribute Name="refObj" AttributeDataType="xs:IDREF" RefAttributeType="ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib/refAbstractObj" />
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_Process" />
      <SupportedRoleClass RefRoleClassPath="AutomationMLBaseLibrariesAMLEd22_11_0@AutomationMLBaseRoleClassLib/AutomationMLBaseRole/Structure" />
    </SystemUnitClass>
    <SystemUnitClass Name="FPD_SystemLimit" ID="dab218c0-dd05-4329-bd96-421fb2e0791f">
      <Version>1.2.0</Version>
      <Attribute Name="Identification" AttributeDataType="xs:string" RefAttributeType="VDI_FPD_AttributeTypeLib/FPD_Identification">
        <Attribute Name="uniqueIdent" AttributeDataType="xs:string" />
        <Attribute Name="longName" AttributeDataType="xs:string" />
        <Attribute Name="shortName" AttributeDataType="xs:string" />
        <Attribute Name="versionNumber" AttributeDataType="xs:string" />
        <Attribute Name="revisionNumber" AttributeDataType="xs:string" />
      </Attribute>
      <Attribute Name="ViewInformation" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Bounds">
        <Attribute Name="position" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Point">
          <Attribute Name="x" AttributeDataType="xs:double" />
          <Attribute Name="y" AttributeDataType="xs:double" />
        </Attribute>
        <Attribute Name="width" AttributeDataType="xs:double" />
        <Attribute Name="height" AttributeDataType="xs:double" />
      </Attribute>
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_SystemLimit" />
    </SystemUnitClass>
    <SystemUnitClass Name="FPD_Object" ID="477b87a3-c587-45cf-868e-8d5cdbeff2b2">
      <Version>1.2.0</Version>
      <Attribute Name="Identification" AttributeDataType="xs:string" RefAttributeType="VDI_FPD_AttributeTypeLib/FPD_Identification">
        <Attribute Name="uniqueIdent" AttributeDataType="xs:string" />
        <Attribute Name="longName" AttributeDataType="xs:string" />
        <Attribute Name="shortName" AttributeDataType="xs:string" />
        <Attribute Name="versionNumber" AttributeDataType="xs:string" />
        <Attribute Name="revisionNumber" AttributeDataType="xs:string" />
      </Attribute>
      <Attribute Name="Characteristics" AttributeDataType="xs:string" />
      <Attribute Name="ViewInformation" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Bounds">
        <Attribute Name="position" AttributeDataType="xs:string" RefAttributeType="OMG_DD@OMG_DD_AttributeTypeLib/DD_Point">
          <Attribute Name="x" AttributeDataType="xs:double" />
          <Attribute Name="y" AttributeDataType="xs:double" />
        </Attribute>
        <Attribute Name="width" AttributeDataType="xs:double" />
        <Attribute Name="height" AttributeDataType="xs:double" />
      </Attribute>
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_Object" />
    </SystemUnitClass>
    <SystemUnitClass Name="FPD_State" ID="84f22de8-4311-45ef-9ed5-ffd61f465320" RefBaseClassPath="VDI_FPD_SystemUnitClassLib/FPD_Object">
      <Version>1.2.0</Version>
      <Attribute Name="refObj" AttributeDataType="xs:IDREF" RefAttributeType="ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib/refBaseObj" />
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_State" />
    </SystemUnitClass>
    <SystemUnitClass Name="FPD_Product" ID="eb2dfc18-66a6-488f-9393-3aa45ce7723a" RefBaseClassPath="VDI_FPD_SystemUnitClassLib/FPD_State">
      <Version>1.2.0</Version>
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_Product" />
      <SupportedRoleClass RefRoleClassPath="AutomationMLBaseLibrariesAMLEd22_11_0@AutomationMLBaseRoleClassLib/AutomationMLBaseRole/Product" />
    </SystemUnitClass>
    <SystemUnitClass Name="FPD_Energy" ID="c9c52313-9d98-4021-8a36-162b59d06f3d" RefBaseClassPath="VDI_FPD_SystemUnitClassLib/FPD_State">
      <Version>1.2.0</Version>
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_Energy" />
    </SystemUnitClass>
    <SystemUnitClass Name="FPD_Information" ID="5c185817-6831-4165-8834-9f2e61f4dac6" RefBaseClassPath="VDI_FPD_SystemUnitClassLib/FPD_State">
      <Version>1.2.0</Version>
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_Information" />
    </SystemUnitClass>
    <SystemUnitClass Name="FPD_ProcessOperator" ID="ce6bd427-deca-42c5-8a8f-0512d669bdf3" RefBaseClassPath="VDI_FPD_SystemUnitClassLib/FPD_Object">
      <Version>1.2.0</Version>
      <Attribute Name="refProcess" AttributeDataType="xs:IDREF" RefAttributeType="ObjectReferences@AutomationML_ObjectReferences_AttributeTypeLib/refDetailObj" />
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_ProcessOperator" />
      <SupportedRoleClass RefRoleClassPath="AutomationMLBaseLibrariesAMLEd22_11_0@AutomationMLBaseRoleClassLib/AutomationMLBaseRole/Process" />
    </SystemUnitClass>
    <SystemUnitClass Name="FPD_TechnicalResource" ID="17899533-d4ac-4628-a223-63e6b6f672e0" RefBaseClassPath="VDI_FPD_SystemUnitClassLib/FPD_Object">
      <Version>1.2.0</Version>
      <SupportedRoleClass RefRoleClassPath="VDI_FPD_RoleClassLib/FPD_TechnicalResource" />
      <SupportedRoleClass RefRoleClassPath="AutomationMLBaseLibrariesAMLEd22_11_0@AutomationMLBaseRoleClassLib/AutomationMLBaseRole/Resource" />
    </SystemUnitClass>
  </SystemUnitClassLib>
  <AttributeTypeLib Name="VDI_FPD_AttributeTypeLib">
    <Version>1.2.0</Version>
    <AttributeType Name="FPD_Identification" AttributeDataType="xs:string">
      <Version>1.2.0</Version>
      <Attribute Name="uniqueIdent" AttributeDataType="xs:string" />
      <Attribute Name="longName" AttributeDataType="xs:string" />
      <Attribute Name="shortName" AttributeDataType="xs:string" />
      <Attribute Name="versionNumber" AttributeDataType="xs:string" />
      <Attribute Name="revisionNumber" AttributeDataType="xs:string" />
    </AttributeType>
    <AttributeType Name="FPD_Characteristic" AttributeDataType="xs:string">
      <Version>1.2.0</Version>
      <Attribute Name="Category" AttributeDataType="xs:string" RefAttributeType="VDI_FPD_AttributeTypeLib/FPD_Identification">
        <Attribute Name="uniqueIdent" AttributeDataType="xs:string" />
        <Attribute Name="longName" AttributeDataType="xs:string" />
        <Attribute Name="shortName" AttributeDataType="xs:string" />
        <Attribute Name="versionNumber" AttributeDataType="xs:string" />
        <Attribute Name="revisionNumber" AttributeDataType="xs:string" />
      </Attribute>
      <Attribute Name="DescriptiveElement" AttributeDataType="xs:string">
        <Attribute Name="valueDeterminationProcess" AttributeDataType="xs:string" />
        <Attribute Name="representivity" AttributeDataType="xs:string" />
        <Attribute Name="setpointValue" AttributeDataType="xs:string">
          <Attribute Name="value" AttributeDataType="xs:string" />
          <Attribute Name="unit" AttributeDataType="xs:string" />
        </Attribute>
        <Attribute Name="validityLimits" AttributeDataType="xs:string">
          <Attribute Name="validityLimit" AttributeDataType="xs:string">
            <Attribute Name="limitType" AttributeDataType="xs:string" />
            <Attribute Name="from" AttributeDataType="xs:double" />
            <Attribute Name="to" AttributeDataType="xs:double" />
          </Attribute>
        </Attribute>
        <Attribute Name="actualValues" AttributeDataType="xs:string">
          <Attribute Name="actualValue" AttributeDataType="xs:string">
            <Attribute Name="value" AttributeDataType="xs:string" />
            <Attribute Name="unit" AttributeDataType="xs:string" />
          </Attribute>
        </Attribute>
      </Attribute>
      <Attribute Name="RelationalElement" AttributeDataType="xs:string">
        <Attribute Name="view" AttributeDataType="xs:string" />
        <Attribute Name="model" AttributeDataType="xs:string" />
        <Attribute Name="regulationsForRelationalGeneration" AttributeDataType="xs:string" />
      </Attribute>
    </AttributeType>
  </AttributeTypeLib>`;
